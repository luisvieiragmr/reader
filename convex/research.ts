import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  MAX_RESEARCH_ATTEMPTS,
  RESEARCH_INTERVAL_MS,
  RESEARCH_LOOKBACK_MS,
  RESEARCH_RETRY_MS,
} from "./activity";
import { upsertArticle } from "./articles";
import { rankSignals } from "../shared/research-signals";

const CLAIM_BATCH = 8;
const SIGNAL_READ_LIMIT = 200;
const CLEANUP_LIMIT = 500;

// `to` is the claim time; a run is current while activity.claimedAt matches it.
const runArgs = {
  userId: v.string(),
  from: v.number(),
  to: v.number(),
};

const subjectSignal = v.object({
  articleId: v.id("articles"),
  title: v.string(),
  excerpt: v.optional(v.string()),
  kind: v.union(v.literal("save"), v.literal("finish"), v.literal("partial")),
  weight: v.number(),
});

const briefArticle = v.object({
  title: v.string(),
  body: v.string(),
  excerpt: v.string(),
  wordCount: v.number(),
});

export const claimDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("activity")
      .withIndex("by_idle_and_researchDueAt", (q) =>
        q.eq("idle", false).lte("researchDueAt", now),
      )
      .take(CLAIM_BATCH);
    for (const row of due) {
      await ctx.db.patch("activity", row._id, {
        windowStart: now,
        researchDueAt: now + RESEARCH_INTERVAL_MS,
        claimedAt: now,
      });
      await ctx.scheduler.runAfter(0, internal.researchAction.runForUser, {
        userId: row.userId,
        from: Math.max(row.researchFrom, now - RESEARCH_LOOKBACK_MS),
        to: now,
      });
    }
    if (due.length === CLAIM_BATCH) {
      await ctx.scheduler.runAfter(0, internal.research.claimDue, {});
    }
    return null;
  },
});

/** Dashboard helper: make one person's brief due now. */
export const dueNow = internalMutation({
  args: { userId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const activity = await loadActivity(ctx, args.userId);
    if (!activity) {
      return false;
    }
    await ctx.db.patch("activity", activity._id, {
      idle: false,
      researchDueAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.research.claimDue, {});
    return true;
  },
});

export const prepare = internalQuery({
  args: runArgs,
  returns: v.union(v.null(), v.array(subjectSignal)),
  handler: async (ctx, args) => {
    if (!(await currentActivity(ctx, args))) {
      return null;
    }
    const rows = await ctx.db
      .query("signals")
      .withIndex("by_user_and_windowStart_and_article", (q) =>
        q
          .eq("userId", args.userId)
          .gte("windowStart", args.from)
          .lt("windowStart", args.to),
      )
      .order("desc")
      .take(SIGNAL_READ_LIMIT);
    const ranked = rankSignals(rows);
    const signals = [];
    for (const signal of ranked) {
      const article = await ctx.db.get("articles", signal.articleId as Id<"articles">);
      if (!article || article.userId !== args.userId || !article.title.trim()) {
        continue;
      }
      signals.push({
        articleId: article._id,
        title: article.title,
        kind: signal.kind,
        weight: signal.weight,
        ...(article.excerpt ? { excerpt: article.excerpt } : {}),
      });
    }
    return signals;
  },
});

export const complete = internalMutation({
  args: {
    ...runArgs,
    status: v.union(v.literal("done"), v.literal("skipped")),
    subject: v.optional(v.string()),
    supportIds: v.optional(v.array(v.id("articles"))),
    article: v.optional(briefArticle),
  },
  returns: v.union(v.null(), v.id("articles")),
  handler: async (ctx, args) => {
    const activity = await currentActivity(ctx, args);
    if (!activity) {
      return null;
    }
    if (args.status === "skipped") {
      await ctx.db.insert("researchRuns", {
        userId: args.userId,
        from: args.from,
        to: args.to,
        status: "skipped",
      });
      await ctx.db.patch("activity", activity._id, {
        claimedAt: null,
        idle: true,
        attempts: 0,
      });
      return null;
    }
    if (!args.article || !args.subject) {
      throw new Error("A written brief needs a subject and an article.");
    }
    const articleId = await upsertArticle(
      ctx,
      args.userId,
      {
        url: briefUrl(args.to),
        title: args.article.title,
        source: "Brief",
        publishedAt: args.to,
        excerpt: args.article.excerpt || undefined,
        bodyHtml: args.article.body,
        wordCount: args.article.wordCount,
      },
      "brief",
    );
    await ctx.db.insert("researchRuns", {
      userId: args.userId,
      from: args.from,
      to: args.to,
      status: "done",
      subject: args.subject,
      supportIds: args.supportIds ?? [],
      articleId,
    });
    await ctx.db.patch("activity", activity._id, {
      researchFrom: args.to,
      claimedAt: null,
      attempts: 0,
    });
    await deleteSignalsBefore(ctx, args.userId, args.to);
    return articleId;
  },
});

export const fail = internalMutation({
  args: { ...runArgs, error: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const activity = await currentActivity(ctx, args);
    if (!activity) {
      return null;
    }
    const attempts = activity.attempts + 1;
    const exhausted = attempts >= MAX_RESEARCH_ATTEMPTS;
    await ctx.db.patch("activity", activity._id, {
      claimedAt: null,
      attempts: exhausted ? 0 : attempts,
      researchDueAt:
        Date.now() + (exhausted ? RESEARCH_INTERVAL_MS : RESEARCH_RETRY_MS),
    });
    await ctx.db.insert("researchRuns", {
      userId: args.userId,
      from: args.from,
      to: args.to,
      status: "failed",
      error: args.error.slice(0, 300),
    });
    return null;
  },
});

export function briefUrl(at: number): string {
  return `urn:reader:brief:${new Date(at).toISOString().slice(0, 10)}`;
}

async function loadActivity(ctx: QueryCtx | MutationCtx, userId: string) {
  return await ctx.db
    .query("activity")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

async function currentActivity(
  ctx: QueryCtx | MutationCtx,
  run: { userId: string; to: number },
): Promise<Doc<"activity"> | null> {
  const activity = await loadActivity(ctx, run.userId);
  if (!activity || activity.claimedAt !== run.to) {
    return null;
  }
  return activity;
}

async function deleteSignalsBefore(
  ctx: MutationCtx,
  userId: string,
  before: number,
) {
  const rows = await ctx.db
    .query("signals")
    .withIndex("by_user_and_windowStart_and_article", (q) =>
      q.eq("userId", userId).lt("windowStart", before),
    )
    .take(CLEANUP_LIMIT);
  for (const row of rows) {
    await ctx.db.delete("signals", row._id);
  }
}

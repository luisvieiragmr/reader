import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  MAX_RESEARCH_ATTEMPTS,
  RESEARCH_INTERVAL_MS,
  RESEARCH_LOOKBACK_MS,
  RESEARCH_RETRY_MS,
} from "./activity";
import { upsertArticle } from "./articles";
import { requireUserId } from "./lib/auth";
import { rankSignals } from "../shared/research-signals";

const CLAIM_BATCH = 8;
const SIGNAL_READ_LIMIT = 200;
const CLEANUP_LIMIT = 500;
const RECENT_SUBJECTS_LIMIT = 10;

// `to` is the claim time; a run is current while activity.claimedAt matches it.
const runArgs = {
  userId: v.string(),
  from: v.number(),
  to: v.number(),
};

const subjectSignal = v.object({
  articleId: v.id("articles"),
  title: v.string(),
  url: v.string(),
  source: v.optional(v.string()),
  excerpt: v.optional(v.string()),
  kind: v.union(v.literal("save"), v.literal("finish"), v.literal("partial")),
  weight: v.number(),
});

const prepareContextResult = v.object({
  signals: v.array(subjectSignal),
  recentSubjects: v.array(v.string()),
  topics: v.array(v.string()),
  disabled: v.boolean(),
});

const supportArticleSummary = v.object({
  _id: v.id("articles"),
  title: v.string(),
  url: v.string(),
  source: v.optional(v.string()),
});

const briefProvenanceResult = v.object({
  subject: v.string(),
  supportArticles: v.array(supportArticleSummary),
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
      const preferences = await loadUserPreferences(ctx, row.userId);
      if (areBriefsDisabled(preferences)) {
        await ctx.db.patch("activity", row._id, {
          claimedAt: null,
          idle: true,
          attempts: 0,
        });
        await deleteSignalsBefore(ctx, row.userId, now - RESEARCH_LOOKBACK_MS);
        continue;
      }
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

async function loadPreparedSignals(
  ctx: QueryCtx,
  args: { userId: string; from: number; to: number },
) {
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
      url: article.url,
      kind: signal.kind,
      weight: signal.weight,
      ...(article.source ? { source: article.source } : {}),
      ...(article.excerpt ? { excerpt: article.excerpt } : {}),
    });
  }
  return signals;
}

export const prepare = internalQuery({
  args: runArgs,
  returns: v.union(v.null(), v.array(subjectSignal)),
  handler: async (ctx, args) => {
    if (!(await currentActivity(ctx, args))) {
      return null;
    }
    const preferences = await loadUserPreferences(ctx, args.userId);
    if (areBriefsDisabled(preferences)) {
      return [];
    }
    return await loadPreparedSignals(ctx, args);
  },
});

export const prepareContext = internalQuery({
  args: runArgs,
  returns: v.union(v.null(), prepareContextResult),
  handler: async (ctx, args) => {
    if (!(await currentActivity(ctx, args))) {
      return null;
    }
    const preferences = await loadUserPreferences(ctx, args.userId);
    const disabled = areBriefsDisabled(preferences);
    const topics = preferences?.topics ?? [];
    if (disabled) {
      return {
        signals: [],
        recentSubjects: [],
        topics,
        disabled: true,
      };
    }
    const [signals, recentRuns] = await Promise.all([
      loadPreparedSignals(ctx, args),
      ctx.db
        .query("researchRuns")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", args.userId).eq("status", "done"),
        )
        .order("desc")
        .take(RECENT_SUBJECTS_LIMIT),
    ]);
    const recentSubjects = recentRuns
      .map((run) => run.subject?.trim())
      .filter((subject): subject is string => Boolean(subject));
    return {
      signals,
      recentSubjects,
      topics,
      disabled: false,
    };
  },
});

export const briefProvenance = query({
  args: { articleId: v.id("articles") },
  returns: v.union(v.null(), briefProvenanceResult),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== userId) {
      return null;
    }
    const [run] = await ctx.db
      .query("researchRuns")
      .withIndex("by_user_and_articleId", (q) =>
        q.eq("userId", userId).eq("articleId", args.articleId),
      )
      .order("desc")
      .take(1);
    if (!run) {
      return null;
    }
    const supportArticles = [];
    for (const supportId of run.supportIds ?? []) {
      const support = await ctx.db.get("articles", supportId);
      if (!support || support.userId !== userId) {
        continue;
      }
      supportArticles.push({
        _id: support._id,
        title: support.title,
        url: support.url,
        ...(support.source ? { source: support.source } : {}),
      });
    }
    return {
      subject: run.subject ?? "",
      supportArticles,
    };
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
      await deleteSignalsBefore(
        ctx,
        args.userId,
        Date.now() - RESEARCH_LOOKBACK_MS,
      );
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

export const cleanupSignalsBefore = internalMutation({
  args: {
    userId: v.string(),
    before: v.number(),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    return await deleteSignalsBefore(ctx, args.userId, args.before);
  },
});

export function briefUrl(at: number): string {
  return `urn:reader:brief:${new Date(at).toISOString().slice(0, 10)}-${at}`;
}

async function loadUserPreferences(
  ctx: QueryCtx | MutationCtx,
  userId: string,
) {
  return await ctx.db
    .query("preferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

function areBriefsDisabled(preferences: Doc<"preferences"> | null): boolean {
  if (!preferences) {
    return false;
  }
  return (preferences.briefsEnabled ?? preferences.enabled) === false;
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
): Promise<number> {
  const rows = await ctx.db
    .query("signals")
    .withIndex("by_user_and_windowStart_and_article", (q) =>
      q.eq("userId", userId).lt("windowStart", before),
    )
    .take(CLEANUP_LIMIT);
  for (const row of rows) {
    await ctx.db.delete("signals", row._id);
  }
  if (rows.length === CLEANUP_LIMIT) {
    await ctx.scheduler.runAfter(0, internal.research.cleanupSignalsBefore, {
      userId,
      before,
    });
  }
  return rows.length;
}

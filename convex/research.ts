import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import {
  MAX_RESEARCH_ATTEMPTS,
  RESEARCH_INTERVAL_MS,
  RESEARCH_LOOKBACK_MS,
  RESEARCH_RETRY_MS,
  TOPIC_RADAR_INTERVAL_MS,
} from "./activity";
import { upsertArticle } from "./articles";
import { readArticleBody } from "./lib/articleBodies";
import { loadActiveLearnedForUser, penalizeLearnedDomain } from "./learning";
import { requireUserId } from "./lib/auth";
import { isDevBackgroundCronsEnabled } from "./lib/devControls";
import { enqueueIndexingJob } from "./searchIndex";
import {
  briefAccentValidator,
  briefExplainerStoredValidator,
} from "./lib/validators";
import { rankSignals } from "../shared/research-signals";

const CLAIM_BATCH = 8;
const SIGNAL_READ_LIMIT = 200;
const CLEANUP_LIMIT = 500;
const RECENT_RUNS_LIMIT = 15;
const RECENT_SUBJECTS_LIMIT = 10;
const IGNORED_BRIEF_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const IGNORED_BRIEF_MAX_PROGRESS = 20;

const briefSlotValidator = v.union(
  v.literal("deepening"),
  v.literal("topic_radar"),
  v.literal("cross_pollination"),
  v.literal("adjacent"),
);

const briefFormatValidator = v.union(
  v.literal("deep_dive"),
  v.literal("debate_map"),
  v.literal("state_of_play"),
  v.literal("field_note"),
);

const briefFeedbackValidator = v.union(
  v.literal("helpful"),
  v.literal("dismissed"),
);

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
  distinctDays: v.number(),
});

const recentRunSummary = v.object({
  subject: v.string(),
  domain: v.optional(v.string()),
  slot: v.optional(briefSlotValidator),
  format: v.optional(briefFormatValidator),
  to: v.number(),
  feedback: v.optional(briefFeedbackValidator),
  ignored: v.optional(v.boolean()),
});

const prepareContextResult = v.object({
  signals: v.array(subjectSignal),
  recentSubjects: v.array(v.string()),
  recentRuns: v.array(recentRunSummary),
  topics: v.array(v.string()),
  learnedTopics: v.array(v.string()),
  mutedTopics: v.array(v.string()),
  canRunTopicRadar: v.boolean(),
  disabled: v.boolean(),
});

const supportArticleSummary = v.object({
  _id: v.id("articles"),
  title: v.string(),
  url: v.string(),
  author: v.optional(v.string()),
  source: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  wordCount: v.optional(v.number()),
});

const briefProvenanceResult = v.object({
  subject: v.string(),
  domain: v.optional(v.string()),
  slot: v.optional(briefSlotValidator),
  format: v.optional(briefFormatValidator),
  feedback: v.optional(briefFeedbackValidator),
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
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return null;
    }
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
    const article = await ctx.db.get(
      "articles",
      signal.articleId as Id<"articles">,
    );
    if (!article || article.userId !== args.userId || !article.title.trim()) {
      continue;
    }
    signals.push({
      articleId: article._id,
      title: article.title,
      url: article.url,
      kind: signal.kind,
      weight: signal.weight,
      distinctDays: signal.distinctDays,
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
        recentRuns: [],
        topics,
        learnedTopics: [],
        mutedTopics: [],
        canRunTopicRadar: false,
        disabled: true,
      };
    }
    const [signals, recentRunRows, learned] = await Promise.all([
      loadPreparedSignals(ctx, args),
      ctx.db
        .query("researchRuns")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", args.userId).eq("status", "done"),
        )
        .order("desc")
        .take(RECENT_RUNS_LIMIT),
      loadActiveLearnedForUser(ctx, args.userId),
    ]);

    const recentRuns = [];
    for (const run of recentRunRows) {
      const subject = run.subject?.trim();
      if (!subject) {
        continue;
      }
      let ignored: boolean | undefined;
      if (
        run.articleId &&
        args.to - run.to >= IGNORED_BRIEF_AGE_MS &&
        run.feedback !== "helpful"
      ) {
        const engagement = await ctx.db
          .query("engagement")
          .withIndex("by_user_and_article", (q) =>
            q.eq("userId", args.userId).eq("articleId", run.articleId!),
          )
          .unique();
        if (!engagement || engagement.maxProgress < IGNORED_BRIEF_MAX_PROGRESS) {
          ignored = true;
        }
      }
      recentRuns.push({
        subject,
        to: run.to,
        ...(run.domain ? { domain: run.domain } : {}),
        ...(run.slot ? { slot: run.slot } : {}),
        ...(run.format ? { format: run.format } : {}),
        ...(run.feedback ? { feedback: run.feedback } : {}),
        ...(ignored ? { ignored: true } : {}),
      });
    }

    const recentSubjects = recentRuns
      .slice(0, RECENT_SUBJECTS_LIMIT)
      .map((run) => run.subject);

    const lastDoneAt = recentRunRows[0]?.to;
    const hasAnyTopics = topics.length + learned.topics.length > 0;
    const canRunTopicRadar =
      hasAnyTopics &&
      (lastDoneAt === undefined ||
        args.to - lastDoneAt >= TOPIC_RADAR_INTERVAL_MS);

    return {
      signals,
      recentSubjects,
      recentRuns,
      topics,
      learnedTopics: learned.topics,
      mutedTopics: learned.mutedTopics,
      canRunTopicRadar,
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
      const signedImageUrl = support.introArtStorageId
        ? await ctx.storage.getUrl(support.introArtStorageId)
        : null;
      const imageUrl = signedImageUrl ?? support.imageUrl;
      supportArticles.push({
        _id: support._id,
        title: support.title,
        url: support.url,
        ...(support.author ? { author: support.author } : {}),
        ...(support.source ? { source: support.source } : {}),
        ...(imageUrl ? { imageUrl } : {}),
        ...(support.publishedAt !== undefined
          ? { publishedAt: support.publishedAt }
          : {}),
        wordCount: support.wordCount,
      });
    }
    return {
      subject: run.subject ?? "",
      ...(run.domain ? { domain: run.domain } : {}),
      ...(run.slot ? { slot: run.slot } : {}),
      ...(run.format ? { format: run.format } : {}),
      ...(run.feedback ? { feedback: run.feedback } : {}),
      supportArticles,
    };
  },
});

export const setBriefFeedback = mutation({
  args: {
    articleId: v.id("articles"),
    feedback: v.union(briefFeedbackValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== userId || article.origin !== "brief") {
      throw new ConvexError("Brief not found.");
    }
    const [run] = await ctx.db
      .query("researchRuns")
      .withIndex("by_user_and_articleId", (q) =>
        q.eq("userId", userId).eq("articleId", args.articleId),
      )
      .order("desc")
      .take(1);
    if (!run) {
      throw new ConvexError("Brief run not found.");
    }
    const previous = run.feedback ?? null;
    if (previous === args.feedback) {
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("researchRuns", run._id, {
      feedback: args.feedback ?? undefined,
      feedbackAt: args.feedback ? now : undefined,
    });
    if (args.feedback === "dismissed" && run.domain) {
      await penalizeLearnedDomain(ctx, userId, run.domain, now);
    }
    return null;
  },
});

export const complete = internalMutation({
  args: {
    ...runArgs,
    status: v.union(v.literal("done"), v.literal("skipped")),
    subject: v.optional(v.string()),
    domain: v.optional(v.string()),
    slot: v.optional(briefSlotValidator),
    format: v.optional(briefFormatValidator),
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
    await enqueueIndexingJob(ctx, {
      userId: args.userId,
      targetKind: "article",
      articleId,
      now: args.to,
    });
    const supportIds = args.supportIds ?? [];
    await ctx.db.insert("researchRuns", {
      userId: args.userId,
      from: args.from,
      to: args.to,
      status: "done",
      subject: args.subject,
      ...(args.domain ? { domain: args.domain } : {}),
      ...(args.slot ? { slot: args.slot } : {}),
      ...(args.format ? { format: args.format } : {}),
      supportIds,
      articleId,
    });

    // Consume only the signals that supported this brief so other reading threads survive.
    if (supportIds.length > 0) {
      const supportSet = new Set<string>(supportIds);
      const windowSignals = await ctx.db
        .query("signals")
        .withIndex("by_user_and_windowStart_and_article", (q) =>
          q
            .eq("userId", args.userId)
            .gte("windowStart", args.from)
            .lt("windowStart", args.to),
        )
        .take(SIGNAL_READ_LIMIT);
      for (const row of windowSignals) {
        if (supportSet.has(row.articleId) && row.consumedAt === undefined) {
          await ctx.db.patch("signals", row._id, { consumedAt: args.to });
        }
      }
    }

    const rollingFloor = Math.max(
      activity.researchFrom,
      args.to - RESEARCH_LOOKBACK_MS,
    );
    await ctx.db.patch("activity", activity._id, {
      researchFrom: rollingFloor,
      claimedAt: null,
      attempts: 0,
    });
    await deleteSignalsBefore(ctx, args.userId, args.to - RESEARCH_LOOKBACK_MS);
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

export const getBriefForIllustration = internalQuery({
  args: {
    userId: v.string(),
    articleId: v.id("articles"),
  },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("articles"),
      title: v.string(),
      bodyHtml: v.string(),
      subject: v.optional(v.string()),
      format: v.optional(briefFormatValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== args.userId) {
      return null;
    }
    const [runList, bodyHtml] = await Promise.all([
      ctx.db
        .query("researchRuns")
        .withIndex("by_user_and_articleId", (q) =>
          q.eq("userId", args.userId).eq("articleId", args.articleId),
        )
        .order("desc")
        .take(1),
      readArticleBody(ctx, article),
    ]);
    const [run] = runList;
    return {
      _id: article._id,
      title: article.title,
      bodyHtml,
      ...(run?.subject ? { subject: run.subject } : {}),
      ...(run?.format ? { format: run.format } : {}),
    };
  },
});

export const saveBriefVisuals = internalMutation({
  args: {
    userId: v.string(),
    articleId: v.id("articles"),
    introArtStorageId: v.optional(v.id("_storage")),
    introArtAlt: v.optional(v.string()),
    briefAccent: v.optional(briefAccentValidator),
    briefVisuals: v.optional(v.array(briefExplainerStoredValidator)),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== args.userId) {
      return null;
    }

    const orphanedStorageIds: Id<"_storage">[] = [];
    if (
      args.introArtStorageId !== undefined &&
      article.introArtStorageId &&
      article.introArtStorageId !== args.introArtStorageId
    ) {
      orphanedStorageIds.push(article.introArtStorageId);
    }
    if (args.briefVisuals !== undefined && article.briefVisuals) {
      const keptPlateIds = new Set<Id<"_storage">>();
      for (const visual of args.briefVisuals) {
        if (visual.kind === "plate") {
          keptPlateIds.add(visual.storageId);
        }
      }
      for (const oldVisual of article.briefVisuals) {
        if (
          oldVisual.kind === "plate" &&
          !keptPlateIds.has(oldVisual.storageId)
        ) {
          orphanedStorageIds.push(oldVisual.storageId);
        }
      }
    }

    await ctx.db.patch("articles", args.articleId, {
      ...(args.introArtStorageId !== undefined
        ? { introArtStorageId: args.introArtStorageId }
        : {}),
      ...(args.introArtAlt !== undefined
        ? { introArtAlt: args.introArtAlt }
        : {}),
      ...(args.briefAccent !== undefined
        ? { briefAccent: args.briefAccent }
        : {}),
      ...(args.briefVisuals !== undefined
        ? { briefVisuals: args.briefVisuals }
        : {}),
    });

    for (const storageId of orphanedStorageIds) {
      try {
        await ctx.storage.delete(storageId);
      } catch {
        // Blob may already have been deleted.
      }
    }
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

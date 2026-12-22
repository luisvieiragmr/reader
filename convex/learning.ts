import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { requireUserId } from "./lib/auth";
import {
  applyInterestEvidence,
  evaluateInterestDecay,
  FINISHED_EVIDENCE_WEIGHT,
  learnedSourceFromArticleUrl,
  MAX_ACTIVE_LEARNED_SOURCES,
  MAX_ACTIVE_LEARNED_TOPICS,
  normalizeInterestKey,
  RETIRE_SCORE_THRESHOLD,
  SAVED_EVIDENCE_WEIGHT,
  type LearnedInterestState,
} from "../shared/interest-learning";
import { normalizeDomainSlug } from "../shared/research-subject";
import { utcDayKey } from "../shared/research-signals";
import {
  MAX_SOURCES,
  MAX_TOPICS,
  normalizeSourceUrl,
  normalizeTopics,
  type SourceLink,
} from "../shared/settings";

const CLAIM_CANDIDATE_SCAN = 48;
const CLAIM_USER_BATCH = 8;
const USER_CANDIDATE_BATCH = 12;
const LEARNED_LIST_LIMIT = 50;
const CLEANUP_PROCESSED_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH = 100;
const ADJACENT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const SUGGESTED_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_SUGGESTED_PER_KIND = 5;
const ADJACENT_PREF_SCAN = 50;
const ADJACENT_CLAIM_BATCH = 4;

type ReadCtx = QueryCtx | MutationCtx;

const learnedItemValidator = v.object({
  _id: v.id("learnedInterests"),
  kind: v.union(v.literal("topic"), v.literal("source")),
  key: v.string(),
  label: v.string(),
  sourceUrl: v.optional(v.string()),
  feedUrl: v.optional(v.string()),
  origin: v.optional(v.union(v.literal("reading"), v.literal("adjacent"))),
  rationale: v.optional(v.string()),
  status: v.union(
    v.literal("candidate"),
    v.literal("suggested"),
    v.literal("active"),
    v.literal("muted"),
  ),
  score: v.number(),
  evidenceCount: v.number(),
  distinctDays: v.number(),
  lastSeenAt: v.number(),
});

const learnedListResult = v.object({
  topics: v.array(learnedItemValidator),
  sources: v.array(learnedItemValidator),
  suggestedTopics: v.array(learnedItemValidator),
  suggestedSources: v.array(learnedItemValidator),
  muted: v.array(learnedItemValidator),
});

const extractionCandidateValidator = v.object({
  candidateId: v.id("learningCandidates"),
  articleId: v.id("articles"),
  reason: v.union(v.literal("saved"), v.literal("finished")),
  title: v.string(),
  url: v.string(),
  source: v.optional(v.string()),
  excerpt: v.optional(v.string()),
});

const extractionContextResult = v.object({
  enabled: v.boolean(),
  candidates: v.array(extractionCandidateValidator),
  existingTopics: v.array(v.string()),
});

const extractedItemValidator = v.object({
  articleId: v.id("articles"),
  reason: v.union(v.literal("saved"), v.literal("finished")),
  url: v.string(),
  intentType: v.union(
    v.literal("enduring_curiosity"),
    v.literal("developing_story"),
    v.literal("ephemeral_task"),
  ),
  topics: v.array(v.string()),
});

function toLearnedItem(row: Doc<"learnedInterests">) {
  return {
    _id: row._id,
    kind: row.kind,
    key: row.key,
    label: row.label,
    ...(row.sourceUrl ? { sourceUrl: row.sourceUrl } : {}),
    ...(row.feedUrl ? { feedUrl: row.feedUrl } : {}),
    ...(row.origin ? { origin: row.origin } : {}),
    ...(row.rationale ? { rationale: row.rationale } : {}),
    status: row.status,
    score: row.score,
    evidenceCount: row.evidenceCount,
    distinctDays: row.distinctDays,
    lastSeenAt: row.lastSeenAt,
  };
}

function toState(row: Doc<"learnedInterests">): LearnedInterestState {
  return {
    status: row.status,
    score: row.score,
    evidenceCount: row.evidenceCount,
    distinctDays: row.distinctDays,
    lastDayKey: row.lastDayKey,
    lastSeenAt: row.lastSeenAt,
    lastUpdatedAt: row.lastUpdatedAt,
    sampleArticleIds: row.sampleArticleIds,
  };
}

export async function isAutoLearnEnabled(
  ctx: ReadCtx,
  userId: string,
): Promise<boolean> {
  const preferences = await ctx.db
    .query("preferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return preferences?.autoLearnEnabled !== false;
}

/** Queue a saved or finished article for batched interest extraction. */
export async function enqueueLearningCandidate(
  ctx: MutationCtx,
  input: {
    userId: string;
    articleId: Id<"articles">;
    reason: "saved" | "finished";
    now: number;
  },
): Promise<void> {
  if (!(await isAutoLearnEnabled(ctx, input.userId))) {
    return;
  }
  const existing = await ctx.db
    .query("learningCandidates")
    .withIndex("by_user_and_article", (q) =>
      q.eq("userId", input.userId).eq("articleId", input.articleId),
    )
    .unique();
  if (!existing) {
    await ctx.db.insert("learningCandidates", {
      userId: input.userId,
      articleId: input.articleId,
      reason: input.reason,
      queuedAt: input.now,
      processed: false,
    });
    return;
  }
  // Upgrade a previously saved candidate when the user later finishes reading it.
  if (input.reason === "finished" && existing.reason === "saved") {
    await ctx.db.patch("learningCandidates", existing._id, {
      reason: "finished",
      queuedAt: input.now,
      processed: false,
    });
  }
}

export async function loadActiveLearnedForUser(
  ctx: ReadCtx,
  userId: string,
): Promise<{
  topics: string[];
  sources: SourceLink[];
  adjacentTopics: Array<{ label: string; rationale?: string }>;
  mutedTopics: string[];
  mutedSourceHosts: string[];
}> {
  const [autoLearn, activeRows, suggestedRows, mutedRows] = await Promise.all([
    isAutoLearnEnabled(ctx, userId),
    ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "active"),
      )
      .take(LEARNED_LIST_LIMIT),
    ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "suggested"),
      )
      .take(LEARNED_LIST_LIMIT),
    ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "muted"),
      )
      .take(LEARNED_LIST_LIMIT),
  ]);

  const mutedTopics = mutedRows
    .filter((row) => row.kind === "topic")
    .map((row) => row.label);
  const mutedSourceHosts = mutedRows
    .filter((row) => row.kind === "source")
    .map((row) => row.key);

  if (!autoLearn) {
    return {
      topics: [],
      sources: [],
      adjacentTopics: [],
      mutedTopics,
      mutedSourceHosts,
    };
  }

  const sortedActive = [...activeRows].sort(
    (a, b) => b.score - a.score || b.lastSeenAt - a.lastSeenAt,
  );

  const topics = sortedActive
    .filter((row) => row.kind === "topic")
    .slice(0, MAX_ACTIVE_LEARNED_TOPICS)
    .map((row) => row.label);

  const sources: SourceLink[] = [];
  for (const row of sortedActive) {
    if (row.kind !== "source") {
      continue;
    }
    const normalized = normalizeSourceUrl(row.sourceUrl ?? `https://${row.key}/`);
    if (!normalized.ok) {
      continue;
    }
    sources.push({
      ...normalized.source,
      ...(row.feedUrl ? { feedUrl: row.feedUrl } : {}),
    });
    if (sources.length >= MAX_ACTIVE_LEARNED_SOURCES) {
      break;
    }
  }

  const adjacentTopics = [...suggestedRows]
    .filter((row) => row.kind === "topic")
    .sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt)
    .slice(0, 3)
    .map((row) => ({
      label: row.label,
      ...(row.rationale ? { rationale: row.rationale } : {}),
    }));

  return { topics, sources, adjacentTopics, mutedTopics, mutedSourceHosts };
}

/** Softly demote or mute a learned topic when the user dismisses a brief in that domain. */
export async function penalizeLearnedDomain(
  ctx: MutationCtx,
  userId: string,
  domain: string,
  now: number,
): Promise<void> {
  const slug = normalizeDomainSlug(domain);
  if (!slug) {
    return;
  }
  const activeTopics = await ctx.db
    .query("learnedInterests")
    .withIndex("by_user_and_kind_and_status", (q) =>
      q.eq("userId", userId).eq("kind", "topic").eq("status", "active"),
    )
    .take(LEARNED_LIST_LIMIT);
  for (const row of activeTopics) {
    const rowSlug = normalizeDomainSlug(row.label);
    if (rowSlug !== slug && row.key !== slug.replace(/-/g, " ")) {
      continue;
    }
    const nextScore = Number((row.score * 0.45).toFixed(4));
    await ctx.db.patch("learnedInterests", row._id, {
      score: nextScore,
      status: nextScore < RETIRE_SCORE_THRESHOLD ? "candidate" : row.status,
      lastUpdatedAt: now,
    });
  }
}

export const claimDue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const pending = await ctx.db
      .query("learningCandidates")
      .withIndex("by_processed_and_queuedAt", (q) => q.eq("processed", false))
      .order("asc")
      .take(CLAIM_CANDIDATE_SCAN);

    const seenUsers = new Set<string>();
    const scheduledUsers: string[] = [];

    for (const candidate of pending) {
      if (seenUsers.has(candidate.userId)) {
        continue;
      }
      seenUsers.add(candidate.userId);
      const enabled = await isAutoLearnEnabled(ctx, candidate.userId);
      if (!enabled) {
        const userRows = await ctx.db
          .query("learningCandidates")
          .withIndex("by_user_and_processed_and_queuedAt", (q) =>
            q.eq("userId", candidate.userId).eq("processed", false),
          )
          .take(USER_CANDIDATE_BATCH);
        for (const row of userRows) {
          await ctx.db.patch("learningCandidates", row._id, {
            processed: true,
            processedAt: now,
          });
        }
        continue;
      }
      scheduledUsers.push(candidate.userId);
      await ctx.scheduler.runAfter(0, internal.learningAction.runForUser, {
        userId: candidate.userId,
        now,
      });
      if (scheduledUsers.length >= CLAIM_USER_BATCH) {
        break;
      }
    }

    return scheduledUsers.length;
  },
});

export const loadForExtraction = internalQuery({
  args: {
    userId: v.string(),
    now: v.number(),
  },
  returns: extractionContextResult,
  handler: async (ctx, args) => {
    const enabled = await isAutoLearnEnabled(ctx, args.userId);
    if (!enabled) {
      return { enabled: false, candidates: [], existingTopics: [] };
    }
    const [pendingRows, preferences, existingLearned] = await Promise.all([
      ctx.db
        .query("learningCandidates")
        .withIndex("by_user_and_processed_and_queuedAt", (q) =>
          q.eq("userId", args.userId).eq("processed", false),
        )
        .order("asc")
        .take(USER_CANDIDATE_BATCH),
      ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .unique(),
      ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_kind_and_status", (q) =>
          q.eq("userId", args.userId).eq("kind", "topic").eq("status", "active"),
        )
        .take(30),
    ]);

    const candidates = [];
    for (const row of pendingRows) {
      const article = await ctx.db.get("articles", row.articleId);
      if (
        !article ||
        article.userId !== args.userId ||
        article.origin === "brief" ||
        !article.title.trim()
      ) {
        continue;
      }
      candidates.push({
        candidateId: row._id,
        articleId: article._id,
        reason: row.reason,
        title: article.title,
        url: article.url,
        ...(article.source ? { source: article.source } : {}),
        ...(article.excerpt ? { excerpt: article.excerpt } : {}),
      });
    }

    const existingTopics = [
      ...(preferences?.topics ?? []),
      ...existingLearned.map((row) => row.label),
    ];

    return {
      enabled: true,
      candidates,
      existingTopics,
    };
  },
});

export const applyExtraction = internalMutation({
  args: {
    userId: v.string(),
    now: v.number(),
    candidateIds: v.array(v.id("learningCandidates")),
    items: v.array(extractedItemValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const [preferences, manualSources] = await Promise.all([
      ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .unique(),
      ctx.db
        .query("sources")
        .withIndex("by_user_and_position", (q) => q.eq("userId", args.userId))
        .take(MAX_SOURCES + 8),
    ]);

    const manualTopicKeys = new Set(
      (preferences?.topics ?? []).map(normalizeInterestKey).filter(Boolean),
    );
    const manualSourceHosts = new Set(
      manualSources.map((source) => source.host.toLowerCase()),
    );

    for (const item of args.items) {
      if (item.intentType === "ephemeral_task") {
        continue;
      }
      const weight =
        item.reason === "finished"
          ? FINISHED_EVIDENCE_WEIGHT
          : SAVED_EVIDENCE_WEIGHT;

      for (const topic of item.topics) {
        const key = normalizeInterestKey(topic);
        if (!key) {
          continue;
        }
        await upsertLearnedInterest(ctx, {
          userId: args.userId,
          kind: "topic",
          key,
          label: topic,
          weight,
          articleId: item.articleId,
          now: args.now,
          isManual: manualTopicKeys.has(key),
        });
      }

      const learnedSource = learnedSourceFromArticleUrl(item.url);
      if (learnedSource) {
        await upsertLearnedInterest(ctx, {
          userId: args.userId,
          kind: "source",
          key: learnedSource.key,
          label: learnedSource.label,
          sourceUrl: learnedSource.sourceUrl,
          weight,
          articleId: item.articleId,
          now: args.now,
          isManual: manualSourceHosts.has(learnedSource.key),
        });
      }
    }

    // Apply time-decay check to currently active learned interests so stale ones auto-retire.
    const activeRows = await ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", args.userId).eq("status", "active"),
      )
      .take(LEARNED_LIST_LIMIT);
    for (const row of activeRows) {
      const decayed = evaluateInterestDecay(toState(row), args.now);
      if (
        decayed.status !== row.status ||
        decayed.score !== row.score ||
        decayed.lastUpdatedAt !== row.lastUpdatedAt
      ) {
        await ctx.db.patch("learnedInterests", row._id, {
          status: decayed.status,
          score: decayed.score,
          lastUpdatedAt: decayed.lastUpdatedAt,
        });
      }
    }

    // Mark processed candidates.
    for (const candidateId of args.candidateIds) {
      const candidate = await ctx.db.get("learningCandidates", candidateId);
      if (candidate && candidate.userId === args.userId) {
        await ctx.db.patch("learningCandidates", candidate._id, {
          processed: true,
          processedAt: args.now,
        });
      }
    }

    // Prune old processed candidates to keep the table small.
    const cutoff = args.now - CLEANUP_PROCESSED_AGE_MS;
    const oldProcessed = await ctx.db
      .query("learningCandidates")
      .withIndex("by_user_and_processed_and_queuedAt", (q) =>
        q
          .eq("userId", args.userId)
          .eq("processed", true)
          .lt("queuedAt", cutoff),
      )
      .take(CLEANUP_BATCH);
    for (const old of oldProcessed) {
      await ctx.db.delete("learningCandidates", old._id);
    }

    return null;
  },
});

async function upsertLearnedInterest(
  ctx: MutationCtx,
  args: {
    userId: string;
    kind: "topic" | "source";
    key: string;
    label: string;
    sourceUrl?: string;
    weight: number;
    articleId: Id<"articles">;
    now: number;
    isManual: boolean;
  },
): Promise<void> {
  const existing = await ctx.db
    .query("learnedInterests")
    .withIndex("by_user_and_kind_and_key", (q) =>
      q
        .eq("userId", args.userId)
        .eq("kind", args.kind)
        .eq("key", args.key),
    )
    .unique();

  const next = applyInterestEvidence({
    existing: existing ? toState(existing) : null,
    weight: args.weight,
    articleId: args.articleId,
    now: args.now,
    isManual: args.isManual,
  });

  if (existing) {
    if (existing.status === "muted") {
      return;
    }
    await ctx.db.patch("learnedInterests", existing._id, {
      status: next.status,
      score: next.score,
      evidenceCount: next.evidenceCount,
      distinctDays: next.distinctDays,
      lastDayKey: next.lastDayKey,
      lastSeenAt: next.lastSeenAt,
      lastUpdatedAt: next.lastUpdatedAt,
      sampleArticleIds: next.sampleArticleIds as Id<"articles">[],
      ...(args.sourceUrl && !existing.sourceUrl
        ? { sourceUrl: args.sourceUrl }
        : {}),
    });
    return;
  }

  await ctx.db.insert("learnedInterests", {
    userId: args.userId,
    kind: args.kind,
    key: args.key,
    label: args.label,
    ...(args.sourceUrl ? { sourceUrl: args.sourceUrl } : {}),
    status: next.status,
    score: next.score,
    evidenceCount: next.evidenceCount,
    distinctDays: next.distinctDays,
    lastDayKey: next.lastDayKey,
    lastSeenAt: next.lastSeenAt,
    lastUpdatedAt: next.lastUpdatedAt,
    sampleArticleIds: next.sampleArticleIds as Id<"articles">[],
  });
}

export const list = query({
  args: {},
  returns: learnedListResult,
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [activeRows, suggestedRows, mutedRows] = await Promise.all([
      ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "active"),
        )
        .take(LEARNED_LIST_LIMIT),
      ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "suggested"),
        )
        .take(LEARNED_LIST_LIMIT),
      ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "muted"),
        )
        .take(LEARNED_LIST_LIMIT),
    ]);

    const sortedActive = [...activeRows].sort(
      (a, b) => b.score - a.score || b.lastSeenAt - a.lastSeenAt,
    );
    const sortedSuggested = [...suggestedRows].sort(
      (a, b) => b.lastUpdatedAt - a.lastUpdatedAt,
    );
    const sortedMuted = [...mutedRows].sort(
      (a, b) => b.lastUpdatedAt - a.lastUpdatedAt,
    );

    return {
      topics: sortedActive
        .filter((row) => row.kind === "topic")
        .slice(0, MAX_ACTIVE_LEARNED_TOPICS)
        .map(toLearnedItem),
      sources: sortedActive
        .filter((row) => row.kind === "source")
        .slice(0, MAX_ACTIVE_LEARNED_SOURCES)
        .map(toLearnedItem),
      suggestedTopics: sortedSuggested
        .filter((row) => row.kind === "topic")
        .slice(0, MAX_SUGGESTED_PER_KIND)
        .map(toLearnedItem),
      suggestedSources: sortedSuggested
        .filter((row) => row.kind === "source")
        .slice(0, MAX_SUGGESTED_PER_KIND)
        .map(toLearnedItem),
      muted: sortedMuted.map(toLearnedItem),
    };
  },
});

export const pin = mutation({
  args: { id: v.id("learnedInterests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("learnedInterests", args.id);
    if (!row || row.userId !== userId) {
      throw new ConvexError("Learned interest not found.");
    }
    const now = Date.now();
    if (row.kind === "topic") {
      const preferences = await ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      const existingTopics = preferences?.topics ?? [];
      const parsed = normalizeTopics([...existingTopics, row.label]);
      if (!parsed.ok) {
        throw new ConvexError(parsed.error);
      }
      if (parsed.topics.length > MAX_TOPICS) {
        throw new ConvexError(`Add at most ${MAX_TOPICS} topics.`);
      }
      if (preferences) {
        await ctx.db.patch("preferences", preferences._id, {
          topics: parsed.topics,
          ...(preferences.enabled ? { nextRunAt: now } : {}),
        });
      } else {
        await ctx.db.insert("preferences", {
          userId,
          topics: parsed.topics,
          enabled: false,
          autoLearnEnabled: true,
          nextRunAt: null,
        });
      }
    } else {
      const normalized = normalizeSourceUrl(
        row.sourceUrl ?? `https://${row.key}/`,
      );
      if (!normalized.ok) {
        throw new ConvexError(normalized.error);
      }
      const existingSources = await ctx.db
        .query("sources")
        .withIndex("by_user_and_position", (q) => q.eq("userId", userId))
        .take(MAX_SOURCES + 8);
      const alreadyExists = existingSources.some(
        (source) =>
          source.url === normalized.source.url ||
          source.host === normalized.source.host,
      );
      if (!alreadyExists) {
        if (existingSources.length >= MAX_SOURCES) {
          throw new ConvexError(`Add at most ${MAX_SOURCES} links.`);
        }
        await ctx.db.insert("sources", {
          userId,
          url: normalized.source.url,
          host: normalized.source.host,
          position: existingSources.length,
          ...(row.feedUrl ? { feedUrl: row.feedUrl } : {}),
        });
      }
      const preferences = await ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      if (preferences?.enabled) {
        await ctx.db.patch("preferences", preferences._id, { nextRunAt: now });
      }
    }

    await ctx.db.delete("learnedInterests", row._id);
    return null;
  },
});

export const mute = mutation({
  args: { id: v.id("learnedInterests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("learnedInterests", args.id);
    if (!row || row.userId !== userId) {
      throw new ConvexError("Learned interest not found.");
    }
    await ctx.db.patch("learnedInterests", row._id, {
      status: "muted",
      lastUpdatedAt: Date.now(),
    });
    return null;
  },
});

export const unmute = mutation({
  args: { id: v.id("learnedInterests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("learnedInterests", args.id);
    if (!row || row.userId !== userId) {
      throw new ConvexError("Learned interest not found.");
    }
    await ctx.db.delete("learnedInterests", row._id);
    return null;
  },
});

export const claimAdjacentDue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const prefs = await ctx.db.query("preferences").take(ADJACENT_PREF_SCAN);
    let scheduled = 0;

    for (const pref of prefs) {
      if (!pref.enabled || pref.autoLearnEnabled === false) {
        continue;
      }
      if (
        pref.lastAdjacentAt !== undefined &&
        now - pref.lastAdjacentAt < ADJACENT_INTERVAL_MS
      ) {
        continue;
      }
      await ctx.db.patch("preferences", pref._id, { lastAdjacentAt: now });
      await ctx.scheduler.runAfter(0, internal.adjacentAction.runForUser, {
        userId: pref.userId,
        now,
      });
      scheduled += 1;
      if (scheduled >= ADJACENT_CLAIM_BATCH) {
        break;
      }
    }

    return scheduled;
  },
});

export const loadForAdjacentExpansion = internalQuery({
  args: { userId: v.string() },
  returns: v.object({
    enabled: v.boolean(),
    topics: v.array(v.string()),
    mutedTopics: v.array(v.string()),
    existingSuggestedTopics: v.array(v.string()),
    excludeHosts: v.array(v.string()),
    knownUrls: v.array(v.string()),
    seedArticles: v.array(
      v.object({
        url: v.string(),
        title: v.string(),
        host: v.string(),
        excerpt: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const [preferences, sources, learned, engagements, recentArticles, recentFinds] =
      await Promise.all([
        ctx.db
          .query("preferences")
          .withIndex("by_user", (q) => q.eq("userId", args.userId))
          .unique(),
        ctx.db
          .query("sources")
          .withIndex("by_user_and_position", (q) => q.eq("userId", args.userId))
          .take(MAX_SOURCES + 8),
        loadActiveLearnedForUser(ctx, args.userId),
        ctx.db
          .query("engagement")
          .withIndex("by_user_and_article", (q) => q.eq("userId", args.userId))
          .order("desc")
          .take(40),
        ctx.db
          .query("articles")
          .withIndex("by_user", (q) => q.eq("userId", args.userId))
          .order("desc")
          .take(60),
        ctx.db
          .query("finds")
          .withIndex("by_user", (q) => q.eq("userId", args.userId))
          .order("desc")
          .take(100),
      ]);

    const enabled = Boolean(
      preferences?.enabled && preferences.autoLearnEnabled !== false,
    );
    if (!enabled) {
      return {
        enabled: false,
        topics: [],
        mutedTopics: [],
        existingSuggestedTopics: [],
        excludeHosts: [],
        knownUrls: [],
        seedArticles: [],
      };
    }

    const topics = Array.from(
      new Set([...(preferences?.topics ?? []), ...learned.topics]),
    );
    const excludeHosts = Array.from(
      new Set([
        ...sources.map((s) => s.host.toLowerCase()),
        ...learned.sources.map((s) => s.host.toLowerCase()),
        ...learned.mutedSourceHosts,
      ]),
    );

    const knownUrls = Array.from(
      new Set([
        ...recentFinds.map((f) => f.url),
        ...recentArticles
          .filter((a) => a.origin !== "brief")
          .map((a) => a.url),
      ]),
    );

    // Pick seed articles: prioritize finished reads (maxProgress >= 80), then saved/bookmarked.
    const finishedIds = engagements
      .filter((e) => e.maxProgress >= 80)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .map((e) => e.articleId);

    const seedMap = new Map<
      string,
      { url: string; title: string; host: string; excerpt?: string }
    >();

    const addSeed = (article: Doc<"articles"> | null) => {
      if (!article || article.userId !== args.userId || article.origin === "brief") {
        return;
      }
      const normalized = normalizeSourceUrl(article.url);
      if (!normalized.ok || seedMap.has(normalized.source.url)) {
        return;
      }
      if (
        normalized.source.host === "x.com" ||
        normalized.source.host === "twitter.com"
      ) {
        return;
      }
      seedMap.set(normalized.source.url, {
        url: normalized.source.url,
        title: article.title,
        host: normalized.source.host,
        ...(article.excerpt ? { excerpt: article.excerpt } : {}),
      });
    };

    for (const id of finishedIds) {
      if (seedMap.size >= 8) {
        break;
      }
      addSeed(await ctx.db.get("articles", id));
    }
    for (const article of recentArticles) {
      if (seedMap.size >= 12) {
        break;
      }
      if (
        article.origin === undefined ||
        article.origin === "saved" ||
        article.origin === "bookmark"
      ) {
        addSeed(article);
      }
    }

    return {
      enabled: true,
      topics,
      mutedTopics: learned.mutedTopics,
      existingSuggestedTopics: learned.adjacentTopics.map((t) => t.label),
      excludeHosts,
      knownUrls,
      seedArticles: Array.from(seedMap.values()),
    };
  },
});

export const applyAdjacentDiscovery = internalMutation({
  args: {
    userId: v.string(),
    now: v.number(),
    suggestedTopics: v.array(
      v.object({
        label: v.string(),
        rationale: v.string(),
      }),
    ),
    suggestedSources: v.array(
      v.object({
        host: v.string(),
        url: v.string(),
        feedUrl: v.string(),
        rationale: v.string(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const dayKey = utcDayKey(args.now);

    // Retire stale un-pinned suggestions older than SUGGESTED_TTL_MS.
    const existingSuggested = await ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", args.userId).eq("status", "suggested"),
      )
      .take(LEARNED_LIST_LIMIT);

    for (const row of existingSuggested) {
      if (args.now - row.lastUpdatedAt > SUGGESTED_TTL_MS) {
        await ctx.db.delete("learnedInterests", row._id);
      }
    }

    const [preferences, manualSources] = await Promise.all([
      ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .unique(),
      ctx.db
        .query("sources")
        .withIndex("by_user_and_position", (q) => q.eq("userId", args.userId))
        .take(MAX_SOURCES + 8),
    ]);

    const manualTopicKeys = new Set(
      (preferences?.topics ?? []).map(normalizeInterestKey).filter(Boolean),
    );
    const manualSourceHosts = new Set(
      manualSources.map((s) => s.host.toLowerCase()),
    );

    for (const topic of args.suggestedTopics.slice(0, MAX_SUGGESTED_PER_KIND)) {
      const key = normalizeInterestKey(topic.label);
      if (!key || manualTopicKeys.has(key)) {
        continue;
      }
      const existing = await ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_kind_and_key", (q) =>
          q.eq("userId", args.userId).eq("kind", "topic").eq("key", key),
        )
        .unique();
      if (existing) {
        if (existing.status === "suggested") {
          await ctx.db.patch("learnedInterests", existing._id, {
            rationale: topic.rationale,
            lastUpdatedAt: args.now,
          });
        }
        continue;
      }
      await ctx.db.insert("learnedInterests", {
        userId: args.userId,
        kind: "topic",
        key,
        label: topic.label,
        origin: "adjacent",
        rationale: topic.rationale,
        status: "suggested",
        score: 1,
        evidenceCount: 0,
        distinctDays: 0,
        lastDayKey: dayKey,
        lastSeenAt: args.now,
        lastUpdatedAt: args.now,
        sampleArticleIds: [],
      });
    }

    for (const source of args.suggestedSources.slice(0, MAX_SUGGESTED_PER_KIND)) {
      const normalized = normalizeSourceUrl(source.url);
      if (!normalized.ok) {
        continue;
      }
      const key = normalized.source.host;
      if (manualSourceHosts.has(key)) {
        continue;
      }
      const existing = await ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_kind_and_key", (q) =>
          q.eq("userId", args.userId).eq("kind", "source").eq("key", key),
        )
        .unique();
      if (existing) {
        if (existing.status === "suggested") {
          await ctx.db.patch("learnedInterests", existing._id, {
            feedUrl: source.feedUrl,
            rationale: source.rationale,
            lastUpdatedAt: args.now,
          });
        }
        continue;
      }
      await ctx.db.insert("learnedInterests", {
        userId: args.userId,
        kind: "source",
        key,
        label: key,
        sourceUrl: normalized.source.url,
        feedUrl: source.feedUrl,
        origin: "adjacent",
        rationale: source.rationale,
        status: "suggested",
        score: 1,
        evidenceCount: 0,
        distinctDays: 0,
        lastDayKey: dayKey,
        lastSeenAt: args.now,
        lastUpdatedAt: args.now,
        sampleArticleIds: [],
      });
    }

    if (preferences) {
      await ctx.db.patch("preferences", preferences._id, {
        lastAdjacentAt: args.now,
      });
    }
    return null;
  },
});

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
import { isDevBackgroundCronsEnabled } from "./lib/devControls";
import {
  pickRepresentativeChunks,
  selectDiverseSeedsByEmbedding,
} from "../shared/finds-semantics";
import {
  applyInterestEvidence,
  evaluateInterestDecay,
  FINISHED_EVIDENCE_WEIGHT,
  learnedSourceFromArticleUrl,
  MAX_ACTIVE_LEARNED_SOURCES,
  MAX_ACTIVE_LEARNED_TOPICS,
  normalizeInterestKey,
  PROMOTE_MIN_DISTINCT_DAYS,
  PROMOTE_MIN_EVIDENCE,
  RETIRE_SCORE_THRESHOLD,
  SAVED_EVIDENCE_WEIGHT,
  type LearnedInterestState,
} from "../shared/interest-learning";
import { normalizeDomainSlug } from "../shared/research-subject";
import { utcDayKey } from "../shared/research-signals";
import {
  MAX_SOURCES,
  MAX_TOPIC_LENGTH,
  MAX_TOPICS,
  normalizeSourceUrl,
  normalizeTopic,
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
const MAX_INTEREST_OPERATIONS = 25;
const MAX_RATIONALE_LENGTH = 120;
const MAX_SEARCH_QUERY_LENGTH = 140;
const MANUAL_ACTIVE_BASE_SCORE = 3.5;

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
  passages: v.optional(v.array(v.string())),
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
  adjacentTopics: Array<{ label: string; rationale?: string; searchQuery?: string }>;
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
      ...(row.searchQuery ? { searchQuery: row.searchQuery } : {}),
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
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return 0;
    }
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
    const [pendingRows, preferences, existingActive, existingCandidates] =
      await Promise.all([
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
        ctx.db
          .query("learnedInterests")
          .withIndex("by_user_and_kind_and_status", (q) =>
            q
              .eq("userId", args.userId)
              .eq("kind", "topic")
              .eq("status", "candidate"),
          )
          .take(20),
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

      // Pull 2 representative chunks closest to the article's document centroid when indexed.
      let passages: string[] = [];
      const doc = await ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_articleId", (q) =>
          q.eq("userId", args.userId).eq("articleId", article._id),
        )
        .unique();
      if (doc && doc.embedding.length > 0) {
        const chunks = await ctx.db
          .query("searchChunks")
          .withIndex("by_user_and_sourceKey", (q) =>
            q.eq("userId", args.userId).eq("sourceKey", doc.sourceKey),
          )
          .take(24);
        passages = pickRepresentativeChunks(chunks, doc.embedding, {
          maxChunks: 2,
          maxCharsPerChunk: 320,
        });
      }

      candidates.push({
        candidateId: row._id,
        articleId: article._id,
        reason: row.reason,
        title: article.title,
        url: article.url,
        ...(article.source ? { source: article.source } : {}),
        ...(article.excerpt ? { excerpt: article.excerpt } : {}),
        ...(passages.length > 0 ? { passages } : {}),
      });
    }

    const existingTopics = Array.from(
      new Set([
        ...(preferences?.topics ?? []),
        ...existingActive.map((row) => row.label),
        ...existingCandidates.map((row) => row.label),
      ]),
    ).slice(0, 45);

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

async function readLearnedList(ctx: ReadCtx, userId: string) {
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
}

export const list = query({
  args: {},
  returns: learnedListResult,
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await readLearnedList(ctx, userId);
  },
});

async function pinLearnedRow(
  ctx: MutationCtx,
  userId: string,
  row: Doc<"learnedInterests">,
  now: number,
): Promise<void> {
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
}

export const pin = mutation({
  args: { id: v.id("learnedInterests") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("learnedInterests", args.id);
    if (!row || row.userId !== userId) {
      throw new ConvexError("Learned interest not found.");
    }
    await pinLearnedRow(ctx, userId, row, Date.now());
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

const interestKindValidator = v.union(v.literal("topic"), v.literal("source"));
const interestActionValidator = v.union(
  v.literal("set_learned"),
  v.literal("set_adjacent"),
  v.literal("pin"),
  v.literal("mute"),
  v.literal("unmute"),
  v.literal("remove"),
);

const interestOperationValidator = v.object({
  action: interestActionValidator,
  id: v.optional(v.string()),
  kind: v.optional(interestKindValidator),
  value: v.optional(v.string()),
  feedUrl: v.optional(v.string()),
  rationale: v.optional(v.string()),
  origin: v.optional(v.union(v.literal("reading"), v.literal("adjacent"))),
});

const appliedInterestOutcomeValidator = v.object({
  action: interestActionValidator,
  kind: interestKindValidator,
  label: v.string(),
  status: v.union(
    v.literal("active"),
    v.literal("suggested"),
    v.literal("muted"),
    v.literal("pinned"),
    v.literal("removed"),
  ),
  id: v.optional(v.id("learnedInterests")),
});

function parseTopicValue(raw: string): { key: string; label: string } {
  const label = normalizeTopic(raw);
  if (!label) {
    throw new ConvexError("Enter a topic.");
  }
  if (label.includes(",")) {
    throw new ConvexError("Provide one topic per operation.");
  }
  if (label.length > MAX_TOPIC_LENGTH) {
    throw new ConvexError(
      `Topics must be ${MAX_TOPIC_LENGTH} characters or fewer.`,
    );
  }
  const key = normalizeInterestKey(label);
  if (!key) {
    throw new ConvexError("Enter a valid topic.");
  }
  return { key, label };
}

function parseSourceValue(
  raw: string,
  rawFeedUrl?: string,
): {
  key: string;
  label: string;
  sourceUrl: string;
  feedUrlProvided: boolean;
  feedUrl?: string;
} {
  const parsed = normalizeSourceUrl(raw);
  if (!parsed.ok) {
    throw new ConvexError(parsed.error);
  }
  let feedUrlProvided = false;
  let feedUrl: string | undefined;
  if (rawFeedUrl !== undefined) {
    feedUrlProvided = true;
    const trimmed = rawFeedUrl.trim();
    if (trimmed) {
      const parsedFeed = normalizeSourceUrl(trimmed);
      if (!parsedFeed.ok) {
        throw new ConvexError(parsedFeed.error);
      }
      feedUrl = parsedFeed.source.url;
    }
  }
  return {
    key: parsed.source.host,
    label: parsed.source.host,
    sourceUrl: parsed.source.url,
    feedUrlProvided,
    feedUrl,
  };
}

function parseRationale(raw?: string): {
  provided: boolean;
  value?: string;
} {
  if (raw === undefined) {
    return { provided: false };
  }
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, MAX_RATIONALE_LENGTH);
  return { provided: true, value: cleaned || undefined };
}

async function resolveOwnedInterestById(
  ctx: MutationCtx,
  userId: string,
  rawId: string,
): Promise<Doc<"learnedInterests">> {
  const normalizedId = ctx.db.normalizeId("learnedInterests", rawId);
  if (!normalizedId) {
    throw new ConvexError("Learned interest not found.");
  }
  const row = await ctx.db.get("learnedInterests", normalizedId);
  if (!row || row.userId !== userId) {
    throw new ConvexError("Learned interest not found.");
  }
  return row;
}

async function resolveExistingInterest(
  ctx: MutationCtx,
  userId: string,
  op: {
    id?: string;
    kind?: "topic" | "source";
    value?: string;
  },
): Promise<Doc<"learnedInterests"> | null> {
  if (op.id !== undefined) {
    const row = await resolveOwnedInterestById(ctx, userId, op.id);
    if (op.kind !== undefined && op.kind !== row.kind) {
      throw new ConvexError("Operation kind does not match existing interest.");
    }
    return row;
  }
  if (!op.kind || !op.value?.trim()) {
    throw new ConvexError("Provide either `id` or both `kind` and `value`.");
  }
  const key =
    op.kind === "topic"
      ? parseTopicValue(op.value).key
      : parseSourceValue(op.value).key;
  return await ctx.db
    .query("learnedInterests")
    .withIndex("by_user_and_kind_and_key", (q) =>
      q.eq("userId", userId).eq("kind", op.kind!).eq("key", key),
    )
    .unique();
}

async function assertNotInManualPreferences(
  ctx: MutationCtx,
  userId: string,
  kind: "topic" | "source",
  key: string,
  label: string,
): Promise<void> {
  if (kind === "topic") {
    const preferences = await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const hasManual = (preferences?.topics ?? []).some(
      (topic) => normalizeInterestKey(topic) === key,
    );
    if (hasManual) {
      throw new ConvexError(`Topic "${label}" is already in manual topics.`);
    }
    return;
  }
  const sources = await ctx.db
    .query("sources")
    .withIndex("by_user_and_position", (q) => q.eq("userId", userId))
    .take(MAX_SOURCES + 8);
  const hasManual = sources.some(
    (source) => source.host.toLowerCase() === key,
  );
  if (hasManual) {
    throw new ConvexError(`Source "${label}" is already in manual sources.`);
  }
}

async function removeFromManualPreferences(
  ctx: MutationCtx,
  userId: string,
  kind: "topic" | "source",
  key: string,
): Promise<void> {
  if (kind === "topic") {
    const preferences = await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (!preferences) {
      return;
    }
    const nextTopics = preferences.topics.filter(
      (topic) => normalizeInterestKey(topic) !== key,
    );
    if (nextTopics.length !== preferences.topics.length) {
      await ctx.db.patch("preferences", preferences._id, {
        topics: nextTopics,
      });
    }
    return;
  }
  const sources = await ctx.db
    .query("sources")
    .withIndex("by_user_and_position", (q) => q.eq("userId", userId))
    .take(MAX_SOURCES + 8);
  const kept: Doc<"sources">[] = [];
  let removedAny = false;
  for (const source of sources) {
    if (source.host.toLowerCase() === key) {
      await ctx.db.delete("sources", source._id);
      removedAny = true;
    } else {
      kept.push(source);
    }
  }
  if (removedAny) {
    for (const [position, source] of kept.entries()) {
      if (source.position !== position) {
        await ctx.db.patch("sources", source._id, { position });
      }
    }
  }
}

async function activeScoreForPromotion(
  ctx: MutationCtx,
  userId: string,
  kind: "topic" | "source",
  existing: Doc<"learnedInterests"> | null,
): Promise<number> {
  const base = Math.max(existing?.score ?? 0, MANUAL_ACTIVE_BASE_SCORE);
  const activeRows = await ctx.db
    .query("learnedInterests")
    .withIndex("by_user_and_kind_and_status", (q) =>
      q.eq("userId", userId).eq("kind", kind).eq("status", "active"),
    )
    .take(LEARNED_LIST_LIMIT);
  const others = activeRows
    .filter((row) => !existing || row._id !== existing._id)
    .sort((a, b) => b.score - a.score || b.lastSeenAt - a.lastSeenAt);
  const cap =
    kind === "topic" ? MAX_ACTIVE_LEARNED_TOPICS : MAX_ACTIVE_LEARNED_SOURCES;
  if (others.length < cap) {
    return base;
  }
  const floorRow = others[cap - 1];
  return floorRow
    ? Math.max(base, Number((floorRow.score + 0.25).toFixed(4)))
    : base;
}

export const applyOperations = mutation({
  args: {
    operations: v.array(interestOperationValidator),
  },
  returns: v.object({
    applied: v.array(appliedInterestOutcomeValidator),
    learned: learnedListResult,
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (args.operations.length === 0) {
      throw new ConvexError("Provide at least one operation.");
    }
    if (args.operations.length > MAX_INTEREST_OPERATIONS) {
      throw new ConvexError(
        `Apply at most ${MAX_INTEREST_OPERATIONS} operations at a time.`,
      );
    }

    const baseNow = Date.now();
    const applied: Array<{
      action:
        | "set_learned"
        | "set_adjacent"
        | "pin"
        | "mute"
        | "unmute"
        | "remove";
      kind: "topic" | "source";
      label: string;
      status: "active" | "suggested" | "muted" | "pinned" | "removed";
      id?: Id<"learnedInterests">;
    }> = [];

    for (const [index, op] of args.operations.entries()) {
      const opNow = baseNow + index;
      const dayKey = utcDayKey(opNow);
      const rationale = parseRationale(op.rationale);

      if (op.action === "pin") {
        const row = await resolveExistingInterest(ctx, userId, op);
        if (!row) {
          throw new ConvexError("Learned interest not found.");
        }
        await pinLearnedRow(ctx, userId, row, opNow);
        applied.push({
          action: "pin",
          kind: row.kind,
          label: row.label,
          status: "pinned",
        });
        continue;
      }

      if (op.action === "unmute") {
        const row = await resolveExistingInterest(ctx, userId, op);
        if (!row) {
          throw new ConvexError("Muted interest not found.");
        }
        if (row.status !== "muted") {
          throw new ConvexError(`"${row.label}" is not muted.`);
        }
        await ctx.db.delete("learnedInterests", row._id);
        applied.push({
          action: "unmute",
          kind: row.kind,
          label: row.label,
          status: "removed",
        });
        continue;
      }

      if (op.action === "remove") {
        const row = await resolveExistingInterest(ctx, userId, op);
        if (!row) {
          throw new ConvexError("Learned interest not found.");
        }
        await ctx.db.delete("learnedInterests", row._id);
        applied.push({
          action: "remove",
          kind: row.kind,
          label: row.label,
          status: "removed",
        });
        continue;
      }

      if (op.action === "mute") {
        let existing: Doc<"learnedInterests"> | null = null;
        let kind: "topic" | "source";
        let key: string;
        let label: string;
        let sourceUrl: string | undefined;
        let feedUrlProvided = false;
        let feedUrl: string | undefined;

        if (op.id !== undefined) {
          existing = await resolveOwnedInterestById(ctx, userId, op.id);
          if (op.kind !== undefined && op.kind !== existing.kind) {
            throw new ConvexError(
              "Operation kind does not match existing interest.",
            );
          }
          kind = existing.kind;
          key = existing.key;
          label = existing.label;
          sourceUrl = existing.sourceUrl;
        } else {
          if (!op.kind || !op.value?.trim()) {
            throw new ConvexError(
              "Provide either `id` or both `kind` and `value`.",
            );
          }
          kind = op.kind;
          if (kind === "topic") {
            const parsed = parseTopicValue(op.value);
            key = parsed.key;
            label = parsed.label;
          } else {
            const parsed = parseSourceValue(op.value, op.feedUrl);
            key = parsed.key;
            label = parsed.label;
            sourceUrl = parsed.sourceUrl;
            feedUrlProvided = parsed.feedUrlProvided;
            feedUrl = parsed.feedUrl;
          }
          existing = await ctx.db
            .query("learnedInterests")
            .withIndex("by_user_and_kind_and_key", (q) =>
              q.eq("userId", userId).eq("kind", kind).eq("key", key),
            )
            .unique();
        }

        let rowId: Id<"learnedInterests">;
        if (existing) {
          await ctx.db.patch("learnedInterests", existing._id, {
            label,
            status: "muted",
            lastUpdatedAt: opNow,
            ...(kind === "source" && sourceUrl ? { sourceUrl } : {}),
            ...(kind === "source" && feedUrlProvided ? { feedUrl } : {}),
            ...(rationale.provided ? { rationale: rationale.value } : {}),
          });
          rowId = existing._id;
        } else {
          rowId = await ctx.db.insert("learnedInterests", {
            userId,
            kind,
            key,
            label,
            ...(kind === "source" && sourceUrl ? { sourceUrl } : {}),
            ...(kind === "source" && feedUrl ? { feedUrl } : {}),
            ...(rationale.value ? { rationale: rationale.value } : {}),
            status: "muted",
            score: 0,
            evidenceCount: 0,
            distinctDays: 0,
            lastDayKey: dayKey,
            lastSeenAt: opNow,
            lastUpdatedAt: opNow,
            sampleArticleIds: [],
          });
        }
        await removeFromManualPreferences(ctx, userId, kind, key);
        applied.push({
          action: "mute",
          kind,
          label,
          status: "muted",
          id: rowId,
        });
        continue;
      }

      // set_learned | set_adjacent
      const targetStatus: "active" | "suggested" =
        op.action === "set_learned" ? "active" : "suggested";
      let existing: Doc<"learnedInterests"> | null = null;
      let kind: "topic" | "source";
      let key: string;
      let label: string;
      let sourceUrl: string | undefined;
      let feedUrlProvided = false;
      let feedUrl: string | undefined;

      if (op.id !== undefined) {
        existing = await resolveOwnedInterestById(ctx, userId, op.id);
        if (op.kind !== undefined && op.kind !== existing.kind) {
          throw new ConvexError(
            "Operation kind does not match existing interest.",
          );
        }
        kind = existing.kind;
        if (kind === "topic") {
          const parsed = parseTopicValue(op.value ?? existing.label);
          if (parsed.key !== existing.key) {
            throw new ConvexError(
              "Cannot change the key of an existing interest by ID; remove it and add a new one.",
            );
          }
          key = parsed.key;
          label = parsed.label;
        } else {
          const parsed = parseSourceValue(
            op.value ?? existing.sourceUrl ?? `https://${existing.key}/`,
            op.feedUrl,
          );
          if (parsed.key !== existing.key) {
            throw new ConvexError(
              "Cannot change the host of an existing source by ID; remove it and add a new one.",
            );
          }
          key = parsed.key;
          label = parsed.label;
          sourceUrl = parsed.sourceUrl;
          feedUrlProvided = parsed.feedUrlProvided;
          feedUrl = parsed.feedUrl;
        }
      } else {
        if (!op.kind || !op.value?.trim()) {
          throw new ConvexError(
            "Provide either `id` or both `kind` and `value`.",
          );
        }
        kind = op.kind;
        if (kind === "topic") {
          const parsed = parseTopicValue(op.value);
          key = parsed.key;
          label = parsed.label;
        } else {
          const parsed = parseSourceValue(op.value, op.feedUrl);
          key = parsed.key;
          label = parsed.label;
          sourceUrl = parsed.sourceUrl;
          feedUrlProvided = parsed.feedUrlProvided;
          feedUrl = parsed.feedUrl;
        }
        existing = await ctx.db
          .query("learnedInterests")
          .withIndex("by_user_and_kind_and_key", (q) =>
            q.eq("userId", userId).eq("kind", kind).eq("key", key),
          )
          .unique();
      }

      await assertNotInManualPreferences(ctx, userId, kind, key, label);

      const origin: "reading" | "adjacent" =
        op.origin ?? (targetStatus === "suggested" ? "adjacent" : "reading");
      const score =
        targetStatus === "active"
          ? await activeScoreForPromotion(ctx, userId, kind, existing)
          : existing?.status === "suggested"
            ? existing.score
            : 1;
      const evidenceCount =
        targetStatus === "active"
          ? Math.max(existing?.evidenceCount ?? 0, PROMOTE_MIN_EVIDENCE)
          : (existing?.evidenceCount ?? 0);
      const distinctDays =
        targetStatus === "active"
          ? Math.max(existing?.distinctDays ?? 0, PROMOTE_MIN_DISTINCT_DAYS)
          : (existing?.distinctDays ?? 0);

      let rowId: Id<"learnedInterests">;
      if (existing) {
        await ctx.db.patch("learnedInterests", existing._id, {
          label,
          origin,
          status: targetStatus,
          score,
          evidenceCount,
          distinctDays,
          lastDayKey: dayKey,
          lastSeenAt: opNow,
          lastUpdatedAt: opNow,
          ...(kind === "source" && sourceUrl ? { sourceUrl } : {}),
          ...(kind === "source" && feedUrlProvided ? { feedUrl } : {}),
          ...(rationale.provided ? { rationale: rationale.value } : {}),
        });
        rowId = existing._id;
      } else {
        rowId = await ctx.db.insert("learnedInterests", {
          userId,
          kind,
          key,
          label,
          origin,
          status: targetStatus,
          score,
          evidenceCount,
          distinctDays,
          lastDayKey: dayKey,
          lastSeenAt: opNow,
          lastUpdatedAt: opNow,
          sampleArticleIds: [],
          ...(kind === "source" && sourceUrl ? { sourceUrl } : {}),
          ...(kind === "source" && feedUrl ? { feedUrl } : {}),
          ...(rationale.value ? { rationale: rationale.value } : {}),
        });
      }

      applied.push({
        action: op.action,
        kind,
        label,
        status: targetStatus,
        id: rowId,
      });
    }

    const learned = await readLearnedList(ctx, userId);
    return { applied, learned };
  },
});

export const claimAdjacentDue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return 0;
    }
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
        embedding: v.optional(v.array(v.float64())),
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

    // Pick seed articles: prioritize finished reads (maxProgress >= 80), then saved/bookmarked,
    // and select across distinct embedding clusters so Exa findSimilar explores broad tastes.
    const finishedIds = engagements
      .filter((e) => e.maxProgress >= 80)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .map((e) => e.articleId);

    const rawSeedMap = new Map<
      string,
      {
        articleId: Id<"articles">;
        url: string;
        title: string;
        host: string;
        excerpt?: string;
      }
    >();

    const addSeed = (article: Doc<"articles"> | null) => {
      if (!article || article.userId !== args.userId || article.origin === "brief") {
        return;
      }
      const normalized = normalizeSourceUrl(article.url);
      if (!normalized.ok || rawSeedMap.has(normalized.source.url)) {
        return;
      }
      if (
        normalized.source.host === "x.com" ||
        normalized.source.host === "twitter.com"
      ) {
        return;
      }
      rawSeedMap.set(normalized.source.url, {
        articleId: article._id,
        url: normalized.source.url,
        title: article.title,
        host: normalized.source.host,
        ...(article.excerpt ? { excerpt: article.excerpt } : {}),
      });
    };

    for (const id of finishedIds) {
      if (rawSeedMap.size >= 14) {
        break;
      }
      addSeed(await ctx.db.get("articles", id));
    }
    for (const article of recentArticles) {
      if (rawSeedMap.size >= 20) {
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

    const rawSeeds = Array.from(rawSeedMap.values());
    const enrichedSeeds = await Promise.all(
      rawSeeds.map(async (seed) => {
        const doc = await ctx.db
          .query("documentEmbeddings")
          .withIndex("by_user_and_articleId", (q) =>
            q.eq("userId", args.userId).eq("articleId", seed.articleId),
          )
          .unique();
        return {
          url: seed.url,
          title: seed.title,
          host: seed.host,
          ...(seed.excerpt ? { excerpt: seed.excerpt } : {}),
          ...(doc && doc.embedding.length > 0
            ? { embedding: doc.embedding }
            : {}),
        };
      }),
    );

    const diverseSeeds = selectDiverseSeedsByEmbedding(enrichedSeeds, 12);

    return {
      enabled: true,
      topics,
      mutedTopics: learned.mutedTopics,
      existingSuggestedTopics: learned.adjacentTopics.map((t) => t.label),
      excludeHosts,
      knownUrls,
      seedArticles: diverseSeeds,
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
        searchQuery: v.optional(v.string()),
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
      const searchQuery = topic.searchQuery
        ?.replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_SEARCH_QUERY_LENGTH);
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
            ...(searchQuery ? { searchQuery } : {}),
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
        ...(searchQuery ? { searchQuery } : {}),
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

import { paginationOptsValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { requireUserId } from "./lib/auth";
import { readArticleBody } from "./lib/articleBodies";
import { isDevBackgroundCronsEnabled } from "./lib/devControls";
import {
  relatedArticleValidator,
  relatedDocumentValidator,
  searchCollectionValidator,
  searchTargetKindValidator,
} from "./lib/validators";
import {
  EMBEDDING_VERSION,
  normalizeBodyForChunking,
  scopeKeyFor,
  sourceKeyFor,
  type SearchCollection,
  type SearchTargetKind,
} from "../shared/content-chunker";
import { briefFormatLabel } from "../shared/research-subject";

const CLAIM_SCAN_LIMIT = 48;
const CLAIM_USER_LIMIT = 6;
const USER_JOB_BATCH_LIMIT = 8;
const MAX_JOB_ATTEMPTS = 3;
const STALE_PROCESSING_MS = 5 * 60 * 1000;
const INDEX_TRIGGER_DELAY_MS = 5_000;
const CHUNK_DELETE_BATCH = 64;
const STATUS_SCAN_LIMIT = 400;
const BACKFILL_ARTICLE_SCAN = 120;
const BACKFILL_HIGHLIGHT_SCAN = 150;
const BACKFILL_MAGAZINE_SCAN = 60;

export { scopeKeyFor, sourceKeyFor, type SearchTargetKind };

export function collectionForArticleOrigin(
  origin: Doc<"articles">["origin"],
): SearchCollection | null {
  if (origin === "found") {
    return null;
  }
  if (origin === "bookmark") {
    return "bookmark";
  }
  if (origin === "brief") {
    return "brief";
  }
  return "saved";
}

/**
 * Upsert a durable pending indexing job and trigger the user's queue worker once
 * if the user has no active/pending worker already queued.
 */
export async function enqueueIndexingJob(
  ctx: MutationCtx,
  input: {
    userId: string;
    targetKind: SearchTargetKind;
    articleId?: Id<"articles">;
    magazinePieceId?: Id<"magazinePieces">;
    highlightId?: Id<"highlights">;
    now?: number;
    scheduleWorker?: boolean;
  },
): Promise<void> {
  const targetId =
    input.targetKind === "article"
      ? input.articleId
      : input.targetKind === "magazinePiece"
        ? input.magazinePieceId
        : input.highlightId;
  if (!targetId) {
    return;
  }
  const now = input.now ?? Date.now();
  const sourceKey = sourceKeyFor(input.targetKind, targetId);

  const shouldCheckSchedule = input.scheduleWorker !== false;
  const [existing, activeProcessing, existingPending] = await Promise.all([
    ctx.db
      .query("indexingJobs")
      .withIndex("by_user_and_sourceKey", (q) =>
        q.eq("userId", input.userId).eq("sourceKey", sourceKey),
      )
      .unique(),
    shouldCheckSchedule
      ? ctx.db
          .query("indexingJobs")
          .withIndex("by_user_and_status", (q) =>
            q.eq("userId", input.userId).eq("status", "processing"),
          )
          .take(1)
      : Promise.resolve([]),
    shouldCheckSchedule
      ? ctx.db
          .query("indexingJobs")
          .withIndex("by_user_and_status", (q) =>
            q.eq("userId", input.userId).eq("status", "pending"),
          )
          .take(1)
      : Promise.resolve([]),
  ]);

  if (existing) {
    await ctx.db.patch("indexingJobs", existing._id, {
      status: "pending",
      attempts: 0,
      lastError: undefined,
      queuedAt: now,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("indexingJobs", {
      userId: input.userId,
      sourceKey,
      targetKind: input.targetKind,
      ...(input.articleId ? { articleId: input.articleId } : {}),
      ...(input.magazinePieceId
        ? { magazinePieceId: input.magazinePieceId }
        : {}),
      ...(input.highlightId ? { highlightId: input.highlightId } : {}),
      status: "pending",
      attempts: 0,
      queuedAt: now,
      updatedAt: now,
    });
  }

  if (shouldCheckSchedule) {
    const hasActiveWorker =
      activeProcessing.length > 0 &&
      now - activeProcessing[0]!.updatedAt < STALE_PROCESSING_MS;
    const alreadyHadPending = existingPending.length > 0;
    if (!hasActiveWorker && !alreadyHadPending) {
      await ctx.scheduler.runAfter(
        INDEX_TRIGGER_DELAY_MS,
        internal.searchIndex.startUserQueueIfIdle,
        { userId: input.userId },
      );
    }
  }
}

/** Immediately remove a deleted source's job, chunks, and doc embedding. */
export async function deleteSourceFromIndex(
  ctx: MutationCtx,
  userId: string,
  sourceKey: string,
): Promise<void> {
  const job = await ctx.db
    .query("indexingJobs")
    .withIndex("by_user_and_sourceKey", (q) =>
      q.eq("userId", userId).eq("sourceKey", sourceKey),
    )
    .unique();
  if (job) {
    await ctx.db.delete("indexingJobs", job._id);
  }

  const docEmb = await ctx.db
    .query("documentEmbeddings")
    .withIndex("by_user_and_sourceKey", (q) =>
      q.eq("userId", userId).eq("sourceKey", sourceKey),
    )
    .unique();
  if (docEmb) {
    await ctx.db.delete("documentEmbeddings", docEmb._id);
  }

  const chunks = await ctx.db
    .query("searchChunks")
    .withIndex("by_user_and_sourceKey", (q) =>
      q.eq("userId", userId).eq("sourceKey", sourceKey),
    )
    .take(CHUNK_DELETE_BATCH);
  for (const chunk of chunks) {
    await ctx.db.delete("searchChunks", chunk._id);
  }
  if (chunks.length === CHUNK_DELETE_BATCH) {
    await ctx.scheduler.runAfter(0, internal.searchIndex.cleanupSourceChunks, {
      userId,
      sourceKey,
    });
  }
}

export const cleanupSourceChunks = internalMutation({
  args: {
    userId: v.string(),
    sourceKey: v.string(),
  },
  returns: v.number(),
  handler: async (ctx, args): Promise<number> => {
    const chunks = await ctx.db
      .query("searchChunks")
      .withIndex("by_user_and_sourceKey", (q) =>
        q.eq("userId", args.userId).eq("sourceKey", args.sourceKey),
      )
      .take(CHUNK_DELETE_BATCH);
    for (const chunk of chunks) {
      await ctx.db.delete("searchChunks", chunk._id);
    }
    if (chunks.length === CHUNK_DELETE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.searchIndex.cleanupSourceChunks, {
        userId: args.userId,
        sourceKey: args.sourceKey,
      });
    }
    return chunks.length;
  },
});

/** Runs via cron as a recovery sweep for stale locks and missed jobs. */
export const claimDue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return 0;
    }
    const now = Date.now();

    // Recover jobs stuck in "processing" after an action crash or timeout,
    // and track users that already have an active worker so cron doesn't spawn duplicates.
    const processing = await ctx.db
      .query("indexingJobs")
      .withIndex("by_status_and_queuedAt", (q) => q.eq("status", "processing"))
      .order("asc")
      .take(CLAIM_SCAN_LIMIT);
    const activeUsers = new Set<string>();
    for (const job of processing) {
      if (now - job.updatedAt >= STALE_PROCESSING_MS) {
        await ctx.db.patch("indexingJobs", job._id, {
          status: job.attempts + 1 >= MAX_JOB_ATTEMPTS ? "failed" : "pending",
          attempts: job.attempts + 1,
          lastError: "Indexing timed out before completion.",
          updatedAt: now,
        });
      } else {
        activeUsers.add(job.userId);
      }
    }

    const pending = await ctx.db
      .query("indexingJobs")
      .withIndex("by_status_and_queuedAt", (q) => q.eq("status", "pending"))
      .order("asc")
      .take(CLAIM_SCAN_LIMIT);

    const seenUsers = new Set<string>();
    for (const job of pending) {
      if (seenUsers.has(job.userId) || activeUsers.has(job.userId)) {
        continue;
      }
      seenUsers.add(job.userId);
      await ctx.scheduler.runAfter(0, internal.searchAction.processUserQueue, {
        userId: job.userId,
      });
      if (seenUsers.size >= CLAIM_USER_LIMIT) {
        break;
      }
    }
    return seenUsers.size;
  },
});

const claimedJobValidator = v.object({
  jobId: v.id("indexingJobs"),
  sourceKey: v.string(),
  targetKind: searchTargetKindValidator,
  articleId: v.optional(v.id("articles")),
  magazinePieceId: v.optional(v.id("magazinePieces")),
  highlightId: v.optional(v.id("highlights")),
});

export const claimUserJobs = internalMutation({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    jobs: v.array(claimedJobValidator),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const limit = Math.max(
      1,
      Math.min(args.limit ?? USER_JOB_BATCH_LIMIT, 16),
    );
    const pending = await ctx.db
      .query("indexingJobs")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", args.userId).eq("status", "pending"),
      )
      .order("asc")
      .take(limit + 1);

    const hasMore = pending.length > limit;
    const batch = pending.slice(0, limit);
    const now = Date.now();

    for (const job of batch) {
      await ctx.db.patch("indexingJobs", job._id, {
        status: "processing",
        updatedAt: now,
      });
    }

    return {
      jobs: batch.map((job) => ({
        jobId: job._id,
        sourceKey: job.sourceKey,
        targetKind: job.targetKind,
        ...(job.articleId ? { articleId: job.articleId } : {}),
        ...(job.magazinePieceId
          ? { magazinePieceId: job.magazinePieceId }
          : {}),
        ...(job.highlightId ? { highlightId: job.highlightId } : {}),
      })),
      hasMore,
    };
  },
});

const loadedIndexTargetValidator = v.union(
  v.object({
    action: v.literal("delete"),
    sourceKey: v.string(),
  }),
  v.object({
    action: v.literal("index"),
    sourceKey: v.string(),
    collection: searchCollectionValidator,
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    magazineIssueNumber: v.optional(v.number()),
    magazinePieceSlug: v.optional(v.string()),
    highlightId: v.optional(v.id("highlights")),
    title: v.string(),
    author: v.optional(v.string()),
    sourceLabel: v.optional(v.string()),
    url: v.optional(v.string()),
    body: v.string(),
    publishedAt: v.optional(v.number()),
    isHighlight: v.boolean(),
    highlightStartOffset: v.optional(v.number()),
    highlightEndOffset: v.optional(v.number()),
    existingContentHash: v.optional(v.string()),
    existingEmbeddingVersion: v.optional(v.string()),
  }),
);

type LoadedIndexTarget =
  | {
      action: "delete";
      sourceKey: string;
    }
  | {
      action: "index";
      sourceKey: string;
      collection: SearchCollection;
      articleId?: Id<"articles">;
      magazinePieceId?: Id<"magazinePieces">;
      magazineIssueNumber?: number;
      magazinePieceSlug?: string;
      highlightId?: Id<"highlights">;
      title: string;
      author?: string;
      sourceLabel?: string;
      url?: string;
      body: string;
      publishedAt?: number;
      isHighlight: boolean;
      highlightStartOffset?: number;
      highlightEndOffset?: number;
      existingContentHash?: string;
      existingEmbeddingVersion?: string;
    };

export const loadTargetForIndexing = internalQuery({
  args: {
    userId: v.string(),
    sourceKey: v.string(),
    targetKind: searchTargetKindValidator,
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    highlightId: v.optional(v.id("highlights")),
  },
  returns: loadedIndexTargetValidator,
  handler: async (ctx, args): Promise<LoadedIndexTarget> => {
    const existingDoc = await ctx.db
      .query("documentEmbeddings")
      .withIndex("by_user_and_sourceKey", (q) =>
        q.eq("userId", args.userId).eq("sourceKey", args.sourceKey),
      )
      .unique();
    const existingChunk = existingDoc
      ? null
      : (
          await ctx.db
            .query("searchChunks")
            .withIndex("by_user_and_sourceKey", (q) =>
              q.eq("userId", args.userId).eq("sourceKey", args.sourceKey),
            )
            .take(1)
        )[0] ?? null;

    const existingContentHash =
      existingDoc?.contentHash ?? existingChunk?.contentHash;
    const existingEmbeddingVersion =
      existingDoc?.embeddingVersion ?? existingChunk?.embeddingVersion;

    if (args.targetKind === "article" && args.articleId) {
      const article = await ctx.db.get("articles", args.articleId);
      if (!article || article.userId !== args.userId) {
        return { action: "delete" as const, sourceKey: args.sourceKey };
      }
      const collection = collectionForArticleOrigin(article.origin);
      if (!collection) {
        return { action: "delete" as const, sourceKey: args.sourceKey };
      }
      const body = await readArticleBody(ctx, article);
      return {
        action: "index" as const,
        sourceKey: args.sourceKey,
        collection,
        articleId: article._id,
        title: article.title,
        ...(article.author ? { author: article.author } : {}),
        ...(article.source ? { sourceLabel: article.source } : {}),
        url: article.url,
        body,
        publishedAt: article.publishedAt ?? article._creationTime,
        isHighlight: false,
        ...(existingContentHash ? { existingContentHash } : {}),
        ...(existingEmbeddingVersion ? { existingEmbeddingVersion } : {}),
      };
    }

    if (args.targetKind === "magazinePiece" && args.magazinePieceId) {
      const piece = await ctx.db.get("magazinePieces", args.magazinePieceId);
      if (
        !piece ||
        piece.userId !== args.userId ||
        piece.kind === "marginalia" ||
        piece.articleId !== undefined
      ) {
        return { action: "delete" as const, sourceKey: args.sourceKey };
      }
      const issue = await ctx.db.get("magazineIssues", piece.issueId);
      if (!issue || issue.userId !== args.userId) {
        return { action: "delete" as const, sourceKey: args.sourceKey };
      }
      const issueLabel = `Queue Issue ${String(issue.issueNumber).padStart(2, "0")}`;
      return {
        action: "index" as const,
        sourceKey: args.sourceKey,
        collection: "magazine" as const,
        magazinePieceId: piece._id,
        magazineIssueNumber: issue.issueNumber,
        magazinePieceSlug: piece.slug,
        title: piece.title,
        ...(piece.byline ? { author: piece.byline } : {}),
        sourceLabel: piece.sourceLabel ?? issueLabel,
        ...(piece.sourceUrl ? { url: piece.sourceUrl } : {}),
        body: piece.bodyHtml,
        publishedAt: issue.publishedAt,
        isHighlight: false,
        ...(existingContentHash ? { existingContentHash } : {}),
        ...(existingEmbeddingVersion ? { existingEmbeddingVersion } : {}),
      };
    }

    if (args.targetKind === "highlight" && args.highlightId) {
      const highlight = await ctx.db.get("highlights", args.highlightId);
      if (!highlight || highlight.userId !== args.userId) {
        return { action: "delete" as const, sourceKey: args.sourceKey };
      }
      let title = "Highlight";
      let author: string | undefined;
      let sourceLabel: string | undefined;
      let url: string | undefined;
      let articleId: Id<"articles"> | undefined;
      let magazinePieceId: Id<"magazinePieces"> | undefined;
      let magazineIssueNumber: number | undefined;
      let magazinePieceSlug: string | undefined;

      if (highlight.articleId) {
        const article = await ctx.db.get("articles", highlight.articleId);
        if (!article || article.userId !== args.userId) {
          return { action: "delete" as const, sourceKey: args.sourceKey };
        }
        articleId = article._id;
        title = article.title;
        author = article.author;
        sourceLabel = article.source;
        url = article.url;
      } else if (highlight.magazinePieceId) {
        const piece = await ctx.db.get(
          "magazinePieces",
          highlight.magazinePieceId,
        );
        if (!piece || piece.userId !== args.userId) {
          return { action: "delete" as const, sourceKey: args.sourceKey };
        }
        const issue = await ctx.db.get("magazineIssues", piece.issueId);
        if (!issue || issue.userId !== args.userId) {
          return { action: "delete" as const, sourceKey: args.sourceKey };
        }
        magazinePieceId = piece._id;
        magazineIssueNumber = issue.issueNumber;
        magazinePieceSlug = piece.slug;
        title = piece.title;
        author = piece.byline;
        sourceLabel =
          piece.sourceLabel ??
          `Queue Issue ${String(issue.issueNumber).padStart(2, "0")}`;
        url = piece.sourceUrl;
      }

      const body = [highlight.prefix, highlight.quote, highlight.suffix]
        .filter((part): part is string => Boolean(part && part.trim()))
        .join(" ")
        .trim();

      return {
        action: "index" as const,
        sourceKey: args.sourceKey,
        collection: "highlight" as const,
        ...(articleId ? { articleId } : {}),
        ...(magazinePieceId ? { magazinePieceId } : {}),
        ...(magazineIssueNumber !== undefined ? { magazineIssueNumber } : {}),
        ...(magazinePieceSlug ? { magazinePieceSlug } : {}),
        highlightId: highlight._id,
        title,
        ...(author ? { author } : {}),
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(url ? { url } : {}),
        body: body || highlight.quote,
        publishedAt: highlight.updatedAt,
        isHighlight: true,
        highlightStartOffset: highlight.startOffset,
        highlightEndOffset: highlight.endOffset,
        ...(existingContentHash ? { existingContentHash } : {}),
        ...(existingEmbeddingVersion ? { existingEmbeddingVersion } : {}),
      };
    }

    return { action: "delete" as const, sourceKey: args.sourceKey };
  },
});

const chunkInsertValidator = v.object({
  seq: v.number(),
  startOffset: v.number(),
  endOffset: v.number(),
  heading: v.optional(v.string()),
  text: v.string(),
  searchText: v.string(),
  anchorText: v.string(),
  embedding: v.array(v.float64()),
});

export const replaceSourceChunks = internalMutation({
  args: {
    userId: v.string(),
    jobId: v.optional(v.id("indexingJobs")),
    sourceKey: v.string(),
    collection: searchCollectionValidator,
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    magazineIssueNumber: v.optional(v.number()),
    magazinePieceSlug: v.optional(v.string()),
    highlightId: v.optional(v.id("highlights")),
    title: v.string(),
    author: v.optional(v.string()),
    sourceLabel: v.optional(v.string()),
    url: v.optional(v.string()),
    publishedAt: v.optional(v.number()),
    contentHash: v.string(),
    embeddingVersion: v.string(),
    clearExisting: v.boolean(),
    finalize: v.boolean(),
    totalChunkCount: v.number(),
    chunks: v.array(chunkInsertValidator),
    docEmbedding: v.optional(v.array(v.float64())),
    related: v.optional(v.array(relatedDocumentValidator)),
    indexedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scopeKey = scopeKeyFor(args.userId, args.collection);

    if (args.clearExisting) {
      let deleted = 0;
      do {
        const old = await ctx.db
          .query("searchChunks")
          .withIndex("by_user_and_sourceKey", (q) =>
            q.eq("userId", args.userId).eq("sourceKey", args.sourceKey),
          )
          .take(CHUNK_DELETE_BATCH);
        deleted = old.length;
        for (const row of old) {
          await ctx.db.delete("searchChunks", row._id);
        }
      } while (deleted === CHUNK_DELETE_BATCH);
    }

    for (const chunk of args.chunks) {
      await ctx.db.insert("searchChunks", {
        userId: args.userId,
        collection: args.collection,
        scopeKey,
        sourceKey: args.sourceKey,
        ...(args.articleId ? { articleId: args.articleId } : {}),
        ...(args.magazinePieceId
          ? { magazinePieceId: args.magazinePieceId }
          : {}),
        ...(args.magazineIssueNumber !== undefined
          ? { magazineIssueNumber: args.magazineIssueNumber }
          : {}),
        ...(args.magazinePieceSlug
          ? { magazinePieceSlug: args.magazinePieceSlug }
          : {}),
        ...(args.highlightId ? { highlightId: args.highlightId } : {}),
        seq: chunk.seq,
        startOffset: chunk.startOffset,
        endOffset: chunk.endOffset,
        title: args.title,
        ...(chunk.heading ? { heading: chunk.heading } : {}),
        ...(args.author ? { author: args.author } : {}),
        ...(args.sourceLabel ? { sourceLabel: args.sourceLabel } : {}),
        ...(args.url ? { url: args.url } : {}),
        text: chunk.text,
        searchText: chunk.searchText,
        anchorText: chunk.anchorText,
        ...(args.publishedAt !== undefined
          ? { publishedAt: args.publishedAt }
          : {}),
        contentHash: args.contentHash,
        embeddingVersion: args.embeddingVersion,
        embedding: chunk.embedding,
        indexedAt: args.indexedAt,
      });
    }

    if (args.finalize) {
      if (args.docEmbedding && args.docEmbedding.length > 0 && args.collection !== "highlight") {
        const existingDoc = await ctx.db
          .query("documentEmbeddings")
          .withIndex("by_user_and_sourceKey", (q) =>
            q.eq("userId", args.userId).eq("sourceKey", args.sourceKey),
          )
          .unique();

        const docFields = {
          collection: args.collection,
          scopeKey,
          ...(args.articleId ? { articleId: args.articleId } : {}),
          ...(args.magazinePieceId
            ? { magazinePieceId: args.magazinePieceId }
            : {}),
          ...(args.magazineIssueNumber !== undefined
            ? { magazineIssueNumber: args.magazineIssueNumber }
            : {}),
          ...(args.magazinePieceSlug
            ? { magazinePieceSlug: args.magazinePieceSlug }
            : {}),
          title: args.title,
          ...(args.sourceLabel ? { sourceLabel: args.sourceLabel } : {}),
          ...(args.url ? { url: args.url } : {}),
          ...(args.publishedAt !== undefined
            ? { publishedAt: args.publishedAt }
            : {}),
          chunkCount: args.totalChunkCount,
          contentHash: args.contentHash,
          embeddingVersion: args.embeddingVersion,
          embedding: args.docEmbedding,
          ...(args.related ? { related: args.related } : {}),
          indexedAt: args.indexedAt,
        };

        if (existingDoc) {
          await ctx.db.patch("documentEmbeddings", existingDoc._id, docFields);
        } else {
          await ctx.db.insert("documentEmbeddings", {
            userId: args.userId,
            sourceKey: args.sourceKey,
            ...docFields,
          });
        }
      }

      if (args.jobId) {
        const job = await ctx.db.get("indexingJobs", args.jobId);
        if (job && job.userId === args.userId) {
          await ctx.db.delete("indexingJobs", job._id);
        }
      }
    }

    return null;
  },
});

export const deleteIndexedSource = internalMutation({
  args: {
    userId: v.string(),
    sourceKey: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deleteSourceFromIndex(ctx, args.userId, args.sourceKey);
    return null;
  },
});

export const markJobDone = internalMutation({
  args: {
    userId: v.string(),
    jobId: v.id("indexingJobs"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get("indexingJobs", args.jobId);
    if (job && job.userId === args.userId) {
      await ctx.db.delete("indexingJobs", job._id);
    }
    return null;
  },
});

export const markJobFailed = internalMutation({
  args: {
    userId: v.string(),
    jobId: v.id("indexingJobs"),
    error: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const job = await ctx.db.get("indexingJobs", args.jobId);
    if (!job || job.userId !== args.userId) {
      return null;
    }
    const attempts = job.attempts + 1;
    await ctx.db.patch("indexingJobs", job._id, {
      status: attempts >= MAX_JOB_ATTEMPTS ? "failed" : "pending",
      attempts,
      lastError: args.error.slice(0, 300),
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Lexical BM25 search via Convex searchIndex (stripped of embedding vectors). */
export const lexicalSearchChunks = internalQuery({
  args: {
    userId: v.string(),
    query: v.string(),
    collections: v.optional(v.array(searchCollectionValidator)),
    limit: v.number(),
  },
  returns: v.array(
    v.object({
      id: v.id("searchChunks"),
      sourceKey: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const text = args.query.trim();
    if (!text) {
      return [];
    }
    const limit = Math.max(1, Math.min(args.limit, 40));
    const collections = args.collections?.length
      ? Array.from(new Set(args.collections))
      : null;

    if (!collections) {
      const rows = await ctx.db
        .query("searchChunks")
        .withSearchIndex("search_text", (q) =>
          q.search("searchText", text).eq("userId", args.userId),
        )
        .take(limit);
      return rows.map((row) => ({ id: row._id, sourceKey: row.sourceKey }));
    }

    const perCollectionLimit = Math.max(
      6,
      Math.ceil(limit / collections.length) + 4,
    );
    const groups = await Promise.all(
      collections.map((collection) =>
        ctx.db
          .query("searchChunks")
          .withSearchIndex("search_text", (q) =>
            q
              .search("searchText", text)
              .eq("userId", args.userId)
              .eq("collection", collection),
          )
          .take(perCollectionLimit),
      ),
    );

    // Interleave across collections in rank order so no single collection starves others.
    const merged: Array<{ id: Id<"searchChunks">; sourceKey: string }> = [];
    const seen = new Set<string>();
    const maxLen = Math.max(...groups.map((g) => g.length), 0);
    for (let rank = 0; rank < maxLen && merged.length < limit; rank += 1) {
      for (const group of groups) {
        const row = group[rank];
        if (!row || seen.has(row._id)) {
          continue;
        }
        seen.add(row._id);
        merged.push({ id: row._id, sourceKey: row.sourceKey });
        if (merged.length >= limit) {
          break;
        }
      }
    }
    return merged;
  },
});

/** Hydrate searchChunk metadata + live provenance context (explicitly omits embedding floats). */
export const hydrateChunks = internalQuery({
  args: {
    userId: v.string(),
    chunkIds: v.array(v.id("searchChunks")),
  },
  returns: v.array(
    v.object({
      id: v.id("searchChunks"),
      collection: searchCollectionValidator,
      sourceKey: v.string(),
      articleId: v.optional(v.id("articles")),
      magazinePieceId: v.optional(v.id("magazinePieces")),
      magazineIssueNumber: v.optional(v.number()),
      magazinePieceSlug: v.optional(v.string()),
      highlightId: v.optional(v.id("highlights")),
      seq: v.number(),
      startOffset: v.number(),
      endOffset: v.number(),
      title: v.string(),
      heading: v.optional(v.string()),
      author: v.optional(v.string()),
      sourceLabel: v.optional(v.string()),
      url: v.optional(v.string()),
      text: v.string(),
      anchorText: v.string(),
      publishedAt: v.optional(v.number()),
      readProgress: v.optional(v.number()),
      highlightCount: v.optional(v.number()),
      highlightColor: v.optional(v.string()),
      briefFormat: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const rawChunks = await Promise.all(
      args.chunkIds.map((id) => ctx.db.get("searchChunks", id)),
    );
    const owned = rawChunks.filter(
      (row): row is Doc<"searchChunks"> =>
        row !== null && row.userId === args.userId,
    );

    const articleIds = new Set<Id<"articles">>();
    const highlightIds = new Set<Id<"highlights">>();
    const briefArticleIds = new Set<Id<"articles">>();
    for (const chunk of owned) {
      if (chunk.articleId) {
        articleIds.add(chunk.articleId);
        if (chunk.collection === "brief") {
          briefArticleIds.add(chunk.articleId);
        }
      }
      if (chunk.highlightId) {
        highlightIds.add(chunk.highlightId);
      }
    }

    const engagementMap = new Map<Id<"articles">, number>();
    const highlightCountMap = new Map<Id<"articles">, number>();
    const briefFormatMap = new Map<Id<"articles">, string>();
    const highlightColorMap = new Map<Id<"highlights">, string>();

    await Promise.all([
      ...Array.from(articleIds).map(async (articleId) => {
        const [eng, highlights] = await Promise.all([
          ctx.db
            .query("engagement")
            .withIndex("by_user_and_article", (q) =>
              q.eq("userId", args.userId).eq("articleId", articleId),
            )
            .unique(),
          ctx.db
            .query("highlights")
            .withIndex("by_user_and_article", (q) =>
              q.eq("userId", args.userId).eq("articleId", articleId),
            )
            .take(25),
        ]);
        if (eng) {
          engagementMap.set(articleId, eng.maxProgress);
        }
        if (highlights.length > 0) {
          highlightCountMap.set(articleId, highlights.length);
        }
      }),
      ...Array.from(briefArticleIds).map(async (articleId) => {
        const [run] = await ctx.db
          .query("researchRuns")
          .withIndex("by_user_and_articleId", (q) =>
            q.eq("userId", args.userId).eq("articleId", articleId),
          )
          .order("desc")
          .take(1);
        if (run?.format) {
          briefFormatMap.set(articleId, briefFormatLabel(run.format));
        }
      }),
      ...Array.from(highlightIds).map(async (highlightId) => {
        const row = await ctx.db.get("highlights", highlightId);
        if (row && row.userId === args.userId && row.color) {
          highlightColorMap.set(highlightId, row.color);
        }
      }),
    ]);

    return owned.map((chunk) => {
      const readProgress = chunk.articleId
        ? engagementMap.get(chunk.articleId)
        : undefined;
      const highlightCount = chunk.articleId
        ? highlightCountMap.get(chunk.articleId)
        : undefined;
      const highlightColor = chunk.highlightId
        ? highlightColorMap.get(chunk.highlightId)
        : undefined;
      const briefFormat = chunk.articleId
        ? briefFormatMap.get(chunk.articleId)
        : undefined;

      return {
        id: chunk._id,
        collection: chunk.collection,
        sourceKey: chunk.sourceKey,
        ...(chunk.articleId ? { articleId: chunk.articleId } : {}),
        ...(chunk.magazinePieceId
          ? { magazinePieceId: chunk.magazinePieceId }
          : {}),
        ...(chunk.magazineIssueNumber !== undefined
          ? { magazineIssueNumber: chunk.magazineIssueNumber }
          : {}),
        ...(chunk.magazinePieceSlug
          ? { magazinePieceSlug: chunk.magazinePieceSlug }
          : {}),
        ...(chunk.highlightId ? { highlightId: chunk.highlightId } : {}),
        seq: chunk.seq,
        startOffset: chunk.startOffset,
        endOffset: chunk.endOffset,
        title: chunk.title,
        ...(chunk.heading ? { heading: chunk.heading } : {}),
        ...(chunk.author ? { author: chunk.author } : {}),
        ...(chunk.sourceLabel ? { sourceLabel: chunk.sourceLabel } : {}),
        ...(chunk.url ? { url: chunk.url } : {}),
        text: chunk.text,
        anchorText: chunk.anchorText,
        ...(chunk.publishedAt !== undefined
          ? { publishedAt: chunk.publishedAt }
          : {}),
        ...(readProgress !== undefined ? { readProgress } : {}),
        ...(highlightCount !== undefined ? { highlightCount } : {}),
        ...(highlightColor ? { highlightColor } : {}),
        ...(briefFormat ? { briefFormat } : {}),
      };
    });
  },
});

export const hydrateChunkKeys = internalQuery({
  args: {
    userId: v.string(),
    chunkIds: v.array(v.id("searchChunks")),
  },
  returns: v.array(
    v.object({
      id: v.id("searchChunks"),
      sourceKey: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const rows = await Promise.all(
      args.chunkIds.map((id) => ctx.db.get("searchChunks", id)),
    );
    const result: Array<{ id: Id<"searchChunks">; sourceKey: string }> = [];
    for (const row of rows) {
      if (row && row.userId === args.userId) {
        result.push({ id: row._id, sourceKey: row.sourceKey });
      }
    }
    return result;
  },
});

export const hydrateRelatedDocs = internalQuery({
  args: {
    userId: v.string(),
    docIds: v.array(v.id("documentEmbeddings")),
    scores: v.array(v.number()),
    excludeSourceKey: v.string(),
  },
  returns: v.array(relatedDocumentValidator),
  handler: async (ctx, args) => {
    const rows = await Promise.all(
      args.docIds.map((id) => ctx.db.get("documentEmbeddings", id)),
    );
    const related = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const score = args.scores[i] ?? 0;
      if (
        !row ||
        row.userId !== args.userId ||
        row.sourceKey === args.excludeSourceKey ||
        score < 0.42
      ) {
        continue;
      }
      related.push({
        sourceKey: row.sourceKey,
        collection: row.collection,
        ...(row.articleId ? { articleId: row.articleId } : {}),
        ...(row.magazinePieceId
          ? { magazinePieceId: row.magazinePieceId }
          : {}),
        ...(row.magazineIssueNumber !== undefined
          ? { magazineIssueNumber: row.magazineIssueNumber }
          : {}),
        ...(row.magazinePieceSlug
          ? { magazinePieceSlug: row.magazinePieceSlug }
          : {}),
        title: row.title,
        ...(row.sourceLabel ? { sourceLabel: row.sourceLabel } : {}),
        score: Math.round(score * 10_000) / 10_000,
      });
      if (related.length >= 5) {
        break;
      }
    }
    return related;
  },
});

type RelatedArticleResult = Infer<typeof relatedArticleValidator>;

/** Fast reactive lookup of precomputed related documents for an article. */
export const getRelatedArticles = query({
  args: { articleId: v.id("articles") },
  returns: v.array(relatedArticleValidator),
  handler: async (ctx, args): Promise<RelatedArticleResult[]> => {
    const userId = await requireUserId(ctx);
    const doc = await ctx.db
      .query("documentEmbeddings")
      .withIndex("by_user_and_articleId", (q) =>
        q.eq("userId", userId).eq("articleId", args.articleId),
      )
      .unique();
    if (!doc?.related?.length) {
      return [];
    }
    const verified = await Promise.all(
      doc.related.map(async (item): Promise<RelatedArticleResult | null> => {
        if (item.articleId) {
          const target = await ctx.db.get("articles", item.articleId);
          if (!target || target.userId !== userId) {
            return null;
          }
          const isBrief =
            target.origin === "brief" || item.collection === "brief";
          const [signedImageUrl, briefRun] = await Promise.all([
            target.introArtStorageId
              ? ctx.storage.getUrl(target.introArtStorageId)
              : Promise.resolve(null),
            isBrief
              ? ctx.db
                  .query("researchRuns")
                  .withIndex("by_user_and_articleId", (q) =>
                    q.eq("userId", userId).eq("articleId", target._id),
                  )
                  .order("desc")
                  .take(1)
                  .then((rows) => rows[0] ?? null)
              : Promise.resolve(null),
          ]);
          const imageUrl = signedImageUrl ?? target.imageUrl;
          const sourceLabel = target.source || item.sourceLabel;
          const publishedAt = isBrief
            ? (target.publishedAt ?? target._creationTime)
            : target.publishedAt;
          return {
            sourceKey: item.sourceKey,
            collection: item.collection,
            articleId: item.articleId,
            title: target.title,
            ...(sourceLabel ? { sourceLabel } : {}),
            url: target.url,
            ...(target.author ? { author: target.author } : {}),
            ...(imageUrl ? { imageUrl } : {}),
            ...(publishedAt !== undefined ? { publishedAt } : {}),
            wordCount: target.wordCount,
            ...(briefRun?.format ? { briefFormat: briefRun.format } : {}),
            score: item.score,
          };
        }
        if (item.magazinePieceId) {
          const target = await ctx.db.get(
            "magazinePieces",
            item.magazinePieceId,
          );
          if (!target || target.userId !== userId) {
            return null;
          }
          const issue = await ctx.db.get("magazineIssues", target.issueId);
          if (!issue || issue.userId !== userId) {
            return null;
          }
          const imageUrl =
            (target.artStorageId
              ? await ctx.storage.getUrl(target.artStorageId)
              : null) ??
            (issue.coverStorageId
              ? await ctx.storage.getUrl(issue.coverStorageId)
              : null);
          const issueLabel = `Queue Issue ${String(issue.issueNumber).padStart(2, "0")}`;
          const sourceLabel =
            target.sourceLabel || item.sourceLabel || issueLabel;
          return {
            sourceKey: item.sourceKey,
            collection: item.collection,
            magazinePieceId: item.magazinePieceId,
            magazineIssueNumber: issue.issueNumber,
            magazinePieceSlug: target.slug,
            title: target.title,
            sourceLabel,
            ...(target.sourceUrl ? { url: target.sourceUrl } : {}),
            ...(target.byline ? { author: target.byline } : {}),
            ...(imageUrl ? { imageUrl } : {}),
            publishedAt: issue.publishedAt,
            wordCount: target.wordCount,
            score: item.score,
          };
        }
        return null;
      }),
    );
    return verified.filter(
      (item): item is NonNullable<typeof item> => item !== null,
    );
  },
});

/** QMD-style status summary: indexed collection counts, pending queue, and active topics. */
export const libraryStatus = query({
  args: {},
  returns: v.object({
    indexedDocuments: v.object({
      saved: v.number(),
      bookmark: v.number(),
      brief: v.number(),
      magazine: v.number(),
      highlight: v.number(),
    }),
    pendingJobs: v.number(),
    failedJobs: v.number(),
    embeddingVersion: v.string(),
    topics: v.array(v.string()),
    learnedTopics: v.array(v.string()),
    topSources: v.array(v.string()),
  }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [
      savedDocs,
      bookmarkDocs,
      briefDocs,
      magazineDocs,
      highlightChunks,
      pendingJobs,
      failedJobs,
      prefs,
      learnedTopics,
      sources,
    ] = await Promise.all([
      ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_collection", (q) =>
          q.eq("userId", userId).eq("collection", "saved"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_collection", (q) =>
          q.eq("userId", userId).eq("collection", "bookmark"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_collection", (q) =>
          q.eq("userId", userId).eq("collection", "brief"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_collection", (q) =>
          q.eq("userId", userId).eq("collection", "magazine"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("searchChunks")
        .withIndex("by_user_and_collection", (q) =>
          q.eq("userId", userId).eq("collection", "highlight"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("indexingJobs")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "pending"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("indexingJobs")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "failed"),
        )
        .take(STATUS_SCAN_LIMIT),
      ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique(),
      ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_kind_and_status", (q) =>
          q.eq("userId", userId).eq("kind", "topic").eq("status", "active"),
        )
        .take(16),
      ctx.db
        .query("sources")
        .withIndex("by_user_and_position", (q) => q.eq("userId", userId))
        .take(20),
    ]);

    return {
      indexedDocuments: {
        saved: savedDocs.length,
        bookmark: bookmarkDocs.length,
        brief: briefDocs.length,
        magazine: magazineDocs.length,
        highlight: highlightChunks.length,
      },
      pendingJobs: pendingJobs.length,
      failedJobs: failedJobs.length,
      embeddingVersion: EMBEDDING_VERSION,
      topics: prefs?.topics ?? [],
      learnedTopics: learnedTopics.map((row) => row.label),
      topSources: sources.map((row) => row.host),
    };
  },
});

const articleSliceHighlightValidator = v.object({
  id: v.id("highlights"),
  quote: v.string(),
  color: v.optional(v.string()),
});

/** QMD-style progressive-disclosure document reader: slices body lines + includes highlights. */
export const getArticleSlice = query({
  args: {
    articleId: v.optional(v.id("articles")),
    magazinePieceId: v.optional(v.id("magazinePieces")),
    fromLine: v.optional(v.number()),
    maxLines: v.optional(v.number()),
    includeHighlights: v.optional(v.boolean()),
  },
  returns: v.union(
    v.null(),
    v.object({
      id: v.string(),
      articleId: v.optional(v.id("articles")),
      magazinePieceId: v.optional(v.id("magazinePieces")),
      magazineIssueNumber: v.optional(v.number()),
      magazinePieceSlug: v.optional(v.string()),
      title: v.string(),
      url: v.optional(v.string()),
      author: v.optional(v.string()),
      source: v.optional(v.string()),
      collection: searchCollectionValidator,
      publishedAt: v.optional(v.number()),
      wordCount: v.number(),
      readProgress: v.optional(v.number()),
      startLine: v.number(),
      endLine: v.number(),
      totalLines: v.number(),
      truncated: v.boolean(),
      content: v.string(),
      highlights: v.array(articleSliceHighlightValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const fromLine = Math.max(1, Math.floor(args.fromLine ?? 1));
    const maxLines = Math.max(1, Math.min(Math.floor(args.maxLines ?? 160), 400));

    if (args.articleId) {
      const article = await ctx.db.get("articles", args.articleId);
      if (!article || article.userId !== userId) {
        return null;
      }

      const [engagement, rawHighlights, bodyHtml] = await Promise.all([
        ctx.db
          .query("engagement")
          .withIndex("by_user_and_article", (q) =>
            q.eq("userId", userId).eq("articleId", article._id),
          )
          .unique(),
        args.includeHighlights === false
          ? Promise.resolve([])
          : ctx.db
              .query("highlights")
              .withIndex("by_user_and_article", (q) =>
                q.eq("userId", userId).eq("articleId", article._id),
              )
              .order("asc")
              .take(50),
        readArticleBody(ctx, article),
      ]);

      const normalized = normalizeBodyForChunking(bodyHtml);
      const allLines = normalized ? normalized.split("\n") : [];
      const totalLines = allLines.length;
      const startIdx = Math.min(totalLines, fromLine - 1);
      const endIdx = Math.min(totalLines, startIdx + maxLines);
      const content = allLines.slice(startIdx, endIdx).join("\n");
      const collection = collectionForArticleOrigin(article.origin) ?? "saved";

      return {
        id: article._id,
        articleId: article._id,
        title: article.title,
        url: article.url,
        ...(article.author ? { author: article.author } : {}),
        ...(article.source ? { source: article.source } : {}),
        collection,
        publishedAt: article.publishedAt ?? article._creationTime,
        wordCount: article.wordCount,
        ...(engagement ? { readProgress: engagement.maxProgress } : {}),
        startLine: totalLines === 0 ? 0 : startIdx + 1,
        endLine: endIdx,
        totalLines,
        truncated: endIdx < totalLines,
        content,
        highlights: rawHighlights.map((h) => ({
          id: h._id,
          quote: h.quote,
          ...(h.color ? { color: h.color } : {}),
        })),
      };
    }

    if (args.magazinePieceId) {
      const piece = await ctx.db.get("magazinePieces", args.magazinePieceId);
      if (!piece || piece.userId !== userId) {
        return null;
      }
      const issue = await ctx.db.get("magazineIssues", piece.issueId);
      if (!issue || issue.userId !== userId) {
        return null;
      }

      const rawHighlights =
        args.includeHighlights === false
          ? []
          : piece.articleId
            ? await ctx.db
                .query("highlights")
                .withIndex("by_user_and_article", (q) =>
                  q.eq("userId", userId).eq("articleId", piece.articleId!),
                )
                .order("asc")
                .take(50)
            : await ctx.db
                .query("highlights")
                .withIndex("by_user_and_magazinePiece", (q) =>
                  q.eq("userId", userId).eq("magazinePieceId", piece._id),
                )
                .order("asc")
                .take(50);

      const normalized = normalizeBodyForChunking(piece.bodyHtml);
      const allLines = normalized ? normalized.split("\n") : [];
      const totalLines = allLines.length;
      const startIdx = Math.min(totalLines, fromLine - 1);
      const endIdx = Math.min(totalLines, startIdx + maxLines);
      const content = allLines.slice(startIdx, endIdx).join("\n");
      const issueLabel = `Queue Issue ${String(issue.issueNumber).padStart(2, "0")}`;

      return {
        id: piece._id,
        ...(piece.articleId ? { articleId: piece.articleId } : {}),
        magazinePieceId: piece._id,
        magazineIssueNumber: issue.issueNumber,
        magazinePieceSlug: piece.slug,
        title: piece.title,
        ...(piece.sourceUrl ? { url: piece.sourceUrl } : {}),
        ...(piece.byline ? { author: piece.byline } : {}),
        source: piece.sourceLabel ?? issueLabel,
        collection: "magazine" as const,
        publishedAt: issue.publishedAt,
        wordCount: piece.wordCount,
        startLine: totalLines === 0 ? 0 : startIdx + 1,
        endLine: endIdx,
        totalLines,
        truncated: endIdx < totalLines,
        content,
        highlights: rawHighlights.map((h) => ({
          id: h._id,
          quote: h.quote,
          ...(h.color ? { color: h.color } : {}),
        })),
      };
    }

    return null;
  },
});

async function enqueueUnindexedForUser(
  ctx: MutationCtx,
  userId: string,
  force = false,
): Promise<number> {
  const now = Date.now();
  const [saved, legacy, bookmarks, briefs, highlights, pieces] =
    await Promise.all([
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "saved"),
        )
        .order("desc")
        .take(BACKFILL_ARTICLE_SCAN),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", undefined),
        )
        .order("desc")
        .take(BACKFILL_ARTICLE_SCAN),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "bookmark"),
        )
        .order("desc")
        .take(BACKFILL_ARTICLE_SCAN),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "brief"),
        )
        .order("desc")
        .take(BACKFILL_ARTICLE_SCAN),
      ctx.db
        .query("highlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(BACKFILL_HIGHLIGHT_SCAN),
      ctx.db
        .query("magazinePieces")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(BACKFILL_MAGAZINE_SCAN),
    ]);

  let enqueued = 0;

  for (const article of [...saved, ...legacy, ...bookmarks, ...briefs]) {
    const sourceKey = sourceKeyFor("article", article._id);
    if (!force) {
      const existing = await ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_sourceKey", (q) =>
          q.eq("userId", userId).eq("sourceKey", sourceKey),
        )
        .unique();
      if (existing && existing.embeddingVersion === EMBEDDING_VERSION) {
        continue;
      }
    }
    await enqueueIndexingJob(ctx, {
      userId,
      targetKind: "article",
      articleId: article._id,
      now,
      scheduleWorker: false,
    });
    enqueued += 1;
  }

  for (const piece of pieces) {
    if (piece.kind === "marginalia" || piece.articleId !== undefined) {
      continue;
    }
    const sourceKey = sourceKeyFor("magazinePiece", piece._id);
    if (!force) {
      const existing = await ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_sourceKey", (q) =>
          q.eq("userId", userId).eq("sourceKey", sourceKey),
        )
        .unique();
      if (existing && existing.embeddingVersion === EMBEDDING_VERSION) {
        continue;
      }
    }
    await enqueueIndexingJob(ctx, {
      userId,
      targetKind: "magazinePiece",
      magazinePieceId: piece._id,
      now,
      scheduleWorker: false,
    });
    enqueued += 1;
  }

  for (const highlight of highlights) {
    const sourceKey = sourceKeyFor("highlight", highlight._id);
    if (!force) {
      const [existing] = await ctx.db
        .query("searchChunks")
        .withIndex("by_user_and_sourceKey", (q) =>
          q.eq("userId", userId).eq("sourceKey", sourceKey),
        )
        .take(1);
      if (existing && existing.embeddingVersion === EMBEDDING_VERSION) {
        continue;
      }
    }
    await enqueueIndexingJob(ctx, {
      userId,
      targetKind: "highlight",
      highlightId: highlight._id,
      now,
      scheduleWorker: false,
    });
    enqueued += 1;
  }

  return enqueued;
}

export const enqueueBackfillForUser = internalMutation({
  args: {
    userId: v.string(),
    force: v.optional(v.boolean()),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const count = await enqueueUnindexedForUser(
      ctx,
      args.userId,
      args.force === true,
    );
    if (count > 0) {
      await ctx.scheduler.runAfter(0, internal.searchAction.processUserQueue, {
        userId: args.userId,
      });
    }
    return count;
  },
});

export const enqueueBackfill = mutation({
  args: { force: v.optional(v.boolean()) },
  returns: v.number(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const count = await enqueueUnindexedForUser(
      ctx,
      userId,
      args.force === true,
    );
    if (count > 0) {
      await ctx.scheduler.runAfter(0, internal.searchAction.processUserQueue, {
        userId,
      });
    }
    return count;
  },
});

export const listUsersForBackfill = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const [prefs, recentArticles] = await Promise.all([
      ctx.db.query("preferences").take(200),
      ctx.db.query("articles").order("desc").take(200),
    ]);
    const users = new Set<string>();
    for (const pref of prefs) {
      users.add(pref.userId);
    }
    for (const article of recentArticles) {
      if (article.userId) {
        users.add(article.userId);
      }
    }
    return Array.from(users);
  },
});

/** Paginated user discovery for full-deployment backfill without hitting read limits. */
export const listUsersPage = internalQuery({
  args: {
    source: v.union(v.literal("preferences"), v.literal("articles")),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    userIds: v.array(v.string()),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    if (args.source === "preferences") {
      const result = await ctx.db.query("preferences").paginate(args.paginationOpts);
      return {
        userIds: result.page.map((row) => row.userId),
        isDone: result.isDone,
        continueCursor: result.continueCursor,
      };
    }
    const result = await ctx.db.query("articles").paginate(args.paginationOpts);
    const userIds: string[] = [];
    for (const row of result.page) {
      if (row.userId) {
        userIds.push(row.userId);
      }
    }
    return {
      userIds,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** Paginated, transaction-safe backfill enqueue for one user and one source table. */
export const enqueueBackfillBatch = internalMutation({
  args: {
    userId: v.string(),
    table: v.union(
      v.literal("articles"),
      v.literal("magazinePieces"),
      v.literal("highlights"),
    ),
    paginationOpts: paginationOptsValidator,
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    enqueued: v.number(),
    scanned: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    const force = args.force === true;
    let enqueued = 0;

    if (args.table === "articles") {
      const page = await ctx.db
        .query("articles")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .paginate(args.paginationOpts);

      for (const article of page.page) {
        if (!collectionForArticleOrigin(article.origin)) {
          continue;
        }
        const sourceKey = sourceKeyFor("article", article._id);
        if (!force) {
          const existing = await ctx.db
            .query("documentEmbeddings")
            .withIndex("by_user_and_sourceKey", (q) =>
              q.eq("userId", args.userId).eq("sourceKey", sourceKey),
            )
            .unique();
          if (existing && existing.embeddingVersion === EMBEDDING_VERSION) {
            continue;
          }
          const job = await ctx.db
            .query("indexingJobs")
            .withIndex("by_user_and_sourceKey", (q) =>
              q.eq("userId", args.userId).eq("sourceKey", sourceKey),
            )
            .unique();
          if (job && (job.status === "pending" || job.status === "processing")) {
            continue;
          }
        }
        await enqueueIndexingJob(ctx, {
          userId: args.userId,
          targetKind: "article",
          articleId: article._id,
          now,
          scheduleWorker: false,
        });
        enqueued += 1;
      }

      return {
        enqueued,
        scanned: page.page.length,
        isDone: page.isDone,
        continueCursor: page.continueCursor,
      };
    }

    if (args.table === "magazinePieces") {
      const page = await ctx.db
        .query("magazinePieces")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .paginate(args.paginationOpts);

      for (const piece of page.page) {
        if (piece.kind === "marginalia" || piece.articleId !== undefined) {
          continue;
        }
        const sourceKey = sourceKeyFor("magazinePiece", piece._id);
        if (!force) {
          const existing = await ctx.db
            .query("documentEmbeddings")
            .withIndex("by_user_and_sourceKey", (q) =>
              q.eq("userId", args.userId).eq("sourceKey", sourceKey),
            )
            .unique();
          if (existing && existing.embeddingVersion === EMBEDDING_VERSION) {
            continue;
          }
          const job = await ctx.db
            .query("indexingJobs")
            .withIndex("by_user_and_sourceKey", (q) =>
              q.eq("userId", args.userId).eq("sourceKey", sourceKey),
            )
            .unique();
          if (job && (job.status === "pending" || job.status === "processing")) {
            continue;
          }
        }
        await enqueueIndexingJob(ctx, {
          userId: args.userId,
          targetKind: "magazinePiece",
          magazinePieceId: piece._id,
          now,
          scheduleWorker: false,
        });
        enqueued += 1;
      }

      return {
        enqueued,
        scanned: page.page.length,
        isDone: page.isDone,
        continueCursor: page.continueCursor,
      };
    }

    const page = await ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .paginate(args.paginationOpts);

    for (const highlight of page.page) {
      const sourceKey = sourceKeyFor("highlight", highlight._id);
      if (!force) {
        const [existing] = await ctx.db
          .query("searchChunks")
          .withIndex("by_user_and_sourceKey", (q) =>
            q.eq("userId", args.userId).eq("sourceKey", sourceKey),
          )
          .take(1);
        if (existing && existing.embeddingVersion === EMBEDDING_VERSION) {
          continue;
        }
        const job = await ctx.db
          .query("indexingJobs")
          .withIndex("by_user_and_sourceKey", (q) =>
            q.eq("userId", args.userId).eq("sourceKey", sourceKey),
          )
          .unique();
        if (job && (job.status === "pending" || job.status === "processing")) {
          continue;
        }
      }
      await enqueueIndexingJob(ctx, {
        userId: args.userId,
        targetKind: "highlight",
        highlightId: highlight._id,
        now,
        scheduleWorker: false,
      });
      enqueued += 1;
    }

    return {
      enqueued,
      scanned: page.page.length,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const startUserQueueIfIdle = internalMutation({
  args: { userId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const [active] = await ctx.db
      .query("indexingJobs")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", args.userId).eq("status", "processing"),
      )
      .take(1);
    if (active && Date.now() - active.updatedAt < STALE_PROCESSING_MS) {
      return false;
    }
    const [pending] = await ctx.db
      .query("indexingJobs")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", args.userId).eq("status", "pending"),
      )
      .take(1);
    if (!pending) {
      return false;
    }
    await ctx.scheduler.runAfter(0, internal.searchAction.processUserQueue, {
      userId: args.userId,
    });
    return true;
  },
});

/** Paginated count slice for deployment-wide backfill verification. */
export const countIndexTablePage = internalQuery({
  args: {
    table: v.union(
      v.literal("articles"),
      v.literal("magazinePieces"),
      v.literal("highlights"),
      v.literal("documentEmbeddings"),
      v.literal("searchChunks"),
    ),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    count: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    if (args.table === "articles") {
      const page = await ctx.db.query("articles").paginate(args.paginationOpts);
      const count = page.page.filter(
        (row) => Boolean(row.userId) && collectionForArticleOrigin(row.origin) !== null,
      ).length;
      return { count, isDone: page.isDone, continueCursor: page.continueCursor };
    }
    if (args.table === "magazinePieces") {
      const page = await ctx.db
        .query("magazinePieces")
        .paginate(args.paginationOpts);
      const count = page.page.filter(
        (row) => row.kind !== "marginalia" && row.articleId === undefined,
      ).length;
      return { count, isDone: page.isDone, continueCursor: page.continueCursor };
    }
    if (args.table === "highlights") {
      const page = await ctx.db
        .query("highlights")
        .paginate(args.paginationOpts);
      return {
        count: page.page.length,
        isDone: page.isDone,
        continueCursor: page.continueCursor,
      };
    }
    if (args.table === "documentEmbeddings") {
      const page = await ctx.db
        .query("documentEmbeddings")
        .paginate(args.paginationOpts);
      return {
        count: page.page.length,
        isDone: page.isDone,
        continueCursor: page.continueCursor,
      };
    }
    const page = await ctx.db
      .query("searchChunks")
      .paginate(args.paginationOpts);
    return {
      count: page.page.length,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** Inspect global indexingJobs queue counts and sample failure errors. */
export const inspectJobQueue = internalQuery({
  args: {},
  returns: v.object({
    pending: v.number(),
    processing: v.number(),
    failed: v.number(),
    failedSamples: v.array(
      v.object({
        sourceKey: v.string(),
        attempts: v.number(),
        lastError: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx) => {
    const [pending, processing, failed] = await Promise.all([
      ctx.db
        .query("indexingJobs")
        .withIndex("by_status_and_queuedAt", (q) => q.eq("status", "pending"))
        .take(1000),
      ctx.db
        .query("indexingJobs")
        .withIndex("by_status_and_queuedAt", (q) =>
          q.eq("status", "processing"),
        )
        .take(1000),
      ctx.db
        .query("indexingJobs")
        .withIndex("by_status_and_queuedAt", (q) => q.eq("status", "failed"))
        .take(1000),
    ]);
    return {
      pending: pending.length,
      processing: processing.length,
      failed: failed.length,
      failedSamples: failed.slice(0, 5).map((job) => ({
        sourceKey: job.sourceKey,
        attempts: job.attempts,
        ...(job.lastError ? { lastError: job.lastError } : {}),
      })),
    };
  },
});

/** Paginated slice of documentEmbeddings for zero-cost related-article refresh after backfill. */
export const listDocEmbeddingsPage = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    items: v.array(
      v.object({
        id: v.id("documentEmbeddings"),
        userId: v.string(),
        sourceKey: v.string(),
        embedding: v.array(v.float64()),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("documentEmbeddings")
      .paginate(args.paginationOpts);
    return {
      items: page.page.map((doc) => ({
        id: doc._id,
        userId: doc.userId,
        sourceKey: doc.sourceKey,
        embedding: doc.embedding,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const patchDocRelatedBatch = internalMutation({
  args: {
    updates: v.array(
      v.object({
        id: v.id("documentEmbeddings"),
        related: v.array(relatedDocumentValidator),
      }),
    ),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    let updated = 0;
    for (const item of args.updates) {
      const existing = await ctx.db.get("documentEmbeddings", item.id);
      if (!existing) {
        continue;
      }
      await ctx.db.patch("documentEmbeddings", item.id, {
        related: item.related,
      });
      updated += 1;
    }
    return updated;
  },
});

/** Fallback lexical scan over unindexed articles when a user's search index hasn't backfilled yet. */
export const unindexedTitleFallback = internalQuery({
  args: {
    userId: v.string(),
    query: v.string(),
    limit: v.number(),
  },
  returns: v.array(
    v.object({
      articleId: v.id("articles"),
      collection: searchCollectionValidator,
      title: v.string(),
      author: v.optional(v.string()),
      sourceLabel: v.optional(v.string()),
      url: v.string(),
      excerpt: v.optional(v.string()),
      publishedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const terms = args.query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    if (terms.length === 0) {
      return [];
    }
    const rows = await ctx.db
      .query("articles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(150);

    const matches = [];
    for (const row of rows) {
      const collection = collectionForArticleOrigin(row.origin);
      if (!collection) {
        continue;
      }
      const haystack = `${row.title} ${row.author ?? ""} ${row.source ?? ""} ${row.excerpt ?? ""}`.toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) {
        continue;
      }
      matches.push({
        articleId: row._id,
        collection,
        title: row.title,
        ...(row.author ? { author: row.author } : {}),
        ...(row.source ? { sourceLabel: row.source } : {}),
        url: row.url,
        ...(row.excerpt ? { excerpt: row.excerpt } : {}),
        publishedAt: row.publishedAt ?? row._creationTime,
      });
      if (matches.length >= args.limit) {
        break;
      }
    }
    return matches;
  },
});

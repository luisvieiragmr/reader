"use node";

import { createOpenAI } from "@ai-sdk/openai";
import { embedMany } from "ai";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { action, env, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireUserId } from "./lib/auth";
import {
  searchCollectionValidator,
  searchSubQueryValidator,
} from "./lib/validators";
import {
  chunkMarkdownDocument,
  computeContentHash,
  type DocumentChunk,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  EMBEDDING_VERSION,
  extractAnchorText,
  formatChunkForEmbedding,
  formatChunkForLexicalIndex,
  meanPoolNormalize,
  normalizeBodyForChunking,
  scopeKeyFor,
  type SearchCollection,
} from "../shared/content-chunker";
import {
  collapseBySource,
  EXPANDED_QUERY_WEIGHT,
  extractSearchSnippet,
  formatProvenanceContext,
  type FusionExplain,
  fuseRankedLists,
  ORIGINAL_QUERY_WEIGHT,
  type RankedListInput,
  type TypedSubQuery,
} from "../shared/hybrid-search";

const EMBED_BATCH_SIZE = 64;
const WRITE_BATCH_SIZE = 25;
const VECTOR_CANDIDATE_LIMIT = 24;
const LEXICAL_CANDIDATE_LIMIT = 24;

async function embedTexts(
  apiKey: string,
  values: string[],
): Promise<number[][]> {
  if (values.length === 0) {
    return [];
  }
  const openai = createOpenAI({ apiKey });
  const model = openai.embedding(EMBEDDING_MODEL);
  const vectors: number[][] = [];

  for (let i = 0; i < values.length; i += EMBED_BATCH_SIZE) {
    const batch = values.slice(i, i + EMBED_BATCH_SIZE);
    const { embeddings } = await embedMany({
      model,
      values: batch,
      providerOptions: {
        openai: { dimensions: EMBEDDING_DIMENSIONS },
      },
    });
    for (const embedding of embeddings) {
      vectors.push(embedding);
    }
  }
  return vectors;
}

async function runChunkVectorSearch(
  ctx: ActionCtx,
  args: {
    userId: string;
    vector: number[];
    collections?: SearchCollection[];
    limit: number;
  },
): Promise<Array<{ _id: Id<"searchChunks">; _score: number }>> {
  const uniqueCollections = args.collections?.length
    ? Array.from(new Set(args.collections))
    : null;

  if (!uniqueCollections) {
    return await ctx.vectorSearch("searchChunks", "by_embedding", {
      vector: args.vector,
      limit: args.limit,
      filter: (q) => q.eq("userId", args.userId),
    });
  }

  const scopeKeys = uniqueCollections.map((collection) =>
    scopeKeyFor(args.userId, collection),
  );
  if (scopeKeys.length === 1) {
    return await ctx.vectorSearch("searchChunks", "by_embedding", {
      vector: args.vector,
      limit: args.limit,
      filter: (q) => q.eq("scopeKey", scopeKeys[0]!),
    });
  }

  return await ctx.vectorSearch("searchChunks", "by_embedding", {
    vector: args.vector,
    limit: args.limit,
    filter: (q) => {
      const exprs = scopeKeys.map((sk) => q.eq("scopeKey", sk));
      return q.or(exprs[0]!, exprs[1]!, ...exprs.slice(2));
    },
  });
}

async function processJobsForUser(
  ctx: ActionCtx,
  userId: string,
  limit = 8,
): Promise<{ processed: number; hasMore: boolean }> {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return { processed: 0, hasMore: false };
  }

  const claimed = await ctx.runMutation(internal.searchIndex.claimUserJobs, {
    userId,
    limit,
  });
  if (claimed.jobs.length === 0) {
    return { processed: 0, hasMore: false };
  }

  let processed = 0;

  for (const job of claimed.jobs) {
    try {
      const target = await ctx.runQuery(
        internal.searchIndex.loadTargetForIndexing,
        {
          userId,
          sourceKey: job.sourceKey,
          targetKind: job.targetKind,
          ...(job.articleId ? { articleId: job.articleId } : {}),
          ...(job.magazinePieceId
            ? { magazinePieceId: job.magazinePieceId }
            : {}),
          ...(job.highlightId ? { highlightId: job.highlightId } : {}),
        },
      );

      if (target.action === "delete") {
        await ctx.runMutation(internal.searchIndex.deleteIndexedSource, {
          userId,
          sourceKey: target.sourceKey,
        });
        processed += 1;
        continue;
      }

      const normalizedBody = target.isHighlight
        ? target.body.replace(/\s+/g, " ").trim()
        : normalizeBodyForChunking(target.body);

      if (!normalizedBody) {
        await ctx.runMutation(internal.searchIndex.deleteIndexedSource, {
          userId,
          sourceKey: target.sourceKey,
        });
        processed += 1;
        continue;
      }

      const contentHash = await computeContentHash({
        collection: target.collection,
        title: target.title,
        body: normalizedBody,
        author: target.author,
        sourceLabel: target.sourceLabel,
      });

      if (
        target.existingContentHash === contentHash &&
        target.existingEmbeddingVersion === EMBEDDING_VERSION
      ) {
        await ctx.runMutation(internal.searchIndex.markJobDone, {
          userId,
          jobId: job.jobId,
        });
        processed += 1;
        continue;
      }

      const chunks: DocumentChunk[] = target.isHighlight
        ? [
            {
              seq: 0,
              startOffset: target.highlightStartOffset ?? 0,
              endOffset: target.highlightEndOffset ?? normalizedBody.length,
              text: normalizedBody,
              anchorText: extractAnchorText(normalizedBody),
            },
          ]
        : chunkMarkdownDocument(normalizedBody);

      if (chunks.length === 0) {
        await ctx.runMutation(internal.searchIndex.markJobDone, {
          userId,
          jobId: job.jobId,
        });
        processed += 1;
        continue;
      }

      const embedInputs = chunks.map((chunk) =>
        formatChunkForEmbedding({
          title: target.title,
          heading: chunk.heading,
          sourceLabel: target.sourceLabel,
          text: chunk.text,
        }),
      );
      const embeddings = await embedTexts(apiKey, embedInputs);
      if (embeddings.length !== chunks.length) {
        throw new Error(
          `Embedding count mismatch (${embeddings.length} vs ${chunks.length}).`,
        );
      }

      const docEmbedding =
        target.collection !== "highlight"
          ? meanPoolNormalize(embeddings)
          : undefined;

      // Precompute top-5 related documents for reactive Reader side panel.
      let related:
        | Array<{
            sourceKey: string;
            collection: SearchCollection;
            articleId?: Id<"articles">;
            magazinePieceId?: Id<"magazinePieces">;
            magazineIssueNumber?: number;
            magazinePieceSlug?: string;
            title: string;
            sourceLabel?: string;
            score: number;
          }>
        | undefined;

      if (docEmbedding && docEmbedding.length === EMBEDDING_DIMENSIONS) {
        const neighbors = await ctx.vectorSearch(
          "documentEmbeddings",
          "by_embedding",
          {
            vector: docEmbedding,
            limit: 8,
            filter: (q) => q.eq("userId", userId),
          },
        );
        if (neighbors.length > 0) {
          related = await ctx.runQuery(
            internal.searchIndex.hydrateRelatedDocs,
            {
              userId,
              docIds: neighbors.map((n) => n._id),
              scores: neighbors.map((n) => n._score),
              excludeSourceKey: target.sourceKey,
            },
          );
        }
      }

      const now = Date.now();
      const preparedChunks = chunks.map((chunk, idx) => ({
        seq: chunk.seq,
        startOffset: chunk.startOffset,
        endOffset: chunk.endOffset,
        ...(chunk.heading ? { heading: chunk.heading } : {}),
        text: chunk.text,
        searchText: formatChunkForLexicalIndex({
          title: target.title,
          heading: chunk.heading,
          author: target.author,
          sourceLabel: target.sourceLabel,
          text: chunk.text,
        }),
        anchorText: chunk.anchorText,
        embedding: embeddings[idx]!,
      }));

      for (let i = 0; i < preparedChunks.length; i += WRITE_BATCH_SIZE) {
        const slice = preparedChunks.slice(i, i + WRITE_BATCH_SIZE);
        const isFirst = i === 0;
        const isLast = i + WRITE_BATCH_SIZE >= preparedChunks.length;
        await ctx.runMutation(internal.searchIndex.replaceSourceChunks, {
          userId,
          ...(isLast ? { jobId: job.jobId } : {}),
          sourceKey: target.sourceKey,
          collection: target.collection,
          ...(target.articleId ? { articleId: target.articleId } : {}),
          ...(target.magazinePieceId
            ? { magazinePieceId: target.magazinePieceId }
            : {}),
          ...(target.magazineIssueNumber !== undefined
            ? { magazineIssueNumber: target.magazineIssueNumber }
            : {}),
          ...(target.magazinePieceSlug
            ? { magazinePieceSlug: target.magazinePieceSlug }
            : {}),
          ...(target.highlightId ? { highlightId: target.highlightId } : {}),
          title: target.title,
          ...(target.author ? { author: target.author } : {}),
          ...(target.sourceLabel ? { sourceLabel: target.sourceLabel } : {}),
          ...(target.url ? { url: target.url } : {}),
          ...(target.publishedAt !== undefined
            ? { publishedAt: target.publishedAt }
            : {}),
          contentHash,
          embeddingVersion: EMBEDDING_VERSION,
          clearExisting: isFirst,
          finalize: isLast,
          totalChunkCount: preparedChunks.length,
          chunks: slice,
          ...(isLast && docEmbedding ? { docEmbedding } : {}),
          ...(isLast && related ? { related } : {}),
          indexedAt: now,
        });
      }

      processed += 1;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown indexing error.";
      console.error(`Search indexing failed for ${job.sourceKey}:`, message);
      await ctx.runMutation(internal.searchIndex.markJobFailed, {
        userId,
        jobId: job.jobId,
        error: message,
      });
    }
  }

  return { processed, hasMore: claimed.hasMore };
}

export const processUserQueue = internalAction({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
  },
  returns: v.number(),
  handler: async (ctx, args): Promise<number> => {
    const result = await processJobsForUser(ctx, args.userId, args.limit ?? 8);
    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.searchAction.processUserQueue, {
        userId: args.userId,
        limit: args.limit ?? 8,
      });
    }
    return result.processed;
  },
});

/** Allows authenticated web/server callers to immediately index freshly saved content. */
export const kickIndexing = action({
  args: { limit: v.optional(v.number()) },
  returns: v.number(),
  handler: async (ctx, args): Promise<number> => {
    const userId = await requireUserId(ctx);
    const result = await processJobsForUser(
      ctx,
      userId,
      Math.max(1, Math.min(args.limit ?? 4, 8)),
    );
    if (result.hasMore) {
      await ctx.scheduler.runAfter(0, internal.searchAction.processUserQueue, {
        userId,
      });
    }
    return result.processed;
  },
});

/** Enqueue & start backfilling every user's existing library safely via pagination (run from Convex dashboard/CLI). */
export const backfillAll = internalAction({
  args: { force: v.optional(v.boolean()) },
  returns: v.object({ users: v.number(), enqueued: v.number() }),
  handler: async (
    ctx,
    args,
  ): Promise<{ users: number; enqueued: number }> => {
    const userSet = new Set<string>();

    for (const source of ["preferences", "articles"] as const) {
      let cursor: string | null = null;
      let isDone = false;
      const numItems = source === "preferences" ? 100 : 25;
      while (!isDone) {
        const page: {
          userIds: string[];
          isDone: boolean;
          continueCursor: string;
        } = await ctx.runQuery(internal.searchIndex.listUsersPage, {
          source,
          paginationOpts: { cursor, numItems },
        });
        for (const userId of page.userIds) {
          userSet.add(userId);
        }
        isDone = page.isDone;
        cursor = page.continueCursor;
      }
    }

    const users = Array.from(userSet);
    let enqueued = 0;

    const tableBatches: Array<{
      table: "articles" | "magazinePieces" | "highlights";
      numItems: number;
    }> = [
      { table: "articles", numItems: 25 },
      { table: "magazinePieces", numItems: 25 },
      { table: "highlights", numItems: 60 },
    ];

    for (const userId of users) {
      let userEnqueued = 0;
      for (const { table, numItems } of tableBatches) {
        let cursor: string | null = null;
        let isDone = false;
        while (!isDone) {
          const page: {
            enqueued: number;
            scanned: number;
            isDone: boolean;
            continueCursor: string;
          } = await ctx.runMutation(internal.searchIndex.enqueueBackfillBatch, {
            userId,
            table,
            paginationOpts: { cursor, numItems },
            ...(args.force ? { force: true } : {}),
          });
          userEnqueued += page.enqueued;
          isDone = page.isDone;
          cursor = page.continueCursor;
        }
      }
      enqueued += userEnqueued;
      await ctx.runMutation(internal.searchIndex.startUserQueueIfIdle, {
        userId,
      });
    }

    return { users: users.length, enqueued };
  },
});

type BackfillReport = {
  indexableArticles: number;
  commissionedMagazinePieces: number;
  highlights: number;
  documentEmbeddings: number;
  searchChunks: number;
  pendingJobs: number;
  processingJobs: number;
  failedJobs: number;
  failedSamples: Array<{
    sourceKey: string;
    attempts: number;
    lastError?: string;
  }>;
};

/** Deployment-wide paginated report of indexable content, embeddings, chunks, and queue status. */
export const backfillReport = internalAction({
  args: {},
  returns: v.object({
    indexableArticles: v.number(),
    commissionedMagazinePieces: v.number(),
    highlights: v.number(),
    documentEmbeddings: v.number(),
    searchChunks: v.number(),
    pendingJobs: v.number(),
    processingJobs: v.number(),
    failedJobs: v.number(),
    failedSamples: v.array(
      v.object({
        sourceKey: v.string(),
        attempts: v.number(),
        lastError: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx): Promise<BackfillReport> => {
    async function countTable(
      table:
        | "articles"
        | "magazinePieces"
        | "highlights"
        | "documentEmbeddings"
        | "searchChunks",
      numItems: number,
    ): Promise<number> {
      let total = 0;
      let cursor: string | null = null;
      let isDone = false;
      while (!isDone) {
        const page: {
          count: number;
          isDone: boolean;
          continueCursor: string;
        } = await ctx.runQuery(internal.searchIndex.countIndexTablePage, {
          table,
          paginationOpts: { cursor, numItems },
        });
        total += page.count;
        isDone = page.isDone;
        cursor = page.continueCursor;
      }
      return total;
    }

    const queuePromise: Promise<{
      pending: number;
      processing: number;
      failed: number;
      failedSamples: Array<{
        sourceKey: string;
        attempts: number;
        lastError?: string;
      }>;
    }> = ctx.runQuery(internal.searchIndex.inspectJobQueue, {});

    const [
      indexableArticles,
      commissionedMagazinePieces,
      highlights,
      documentEmbeddings,
      searchChunks,
      queue,
    ] = await Promise.all([
      countTable("articles", 25),
      countTable("magazinePieces", 25),
      countTable("highlights", 100),
      countTable("documentEmbeddings", 40),
      countTable("searchChunks", 40),
      queuePromise,
    ]);

    return {
      indexableArticles,
      commissionedMagazinePieces,
      highlights,
      documentEmbeddings,
      searchChunks,
      pendingJobs: queue.pending,
      processingJobs: queue.processing,
      failedJobs: queue.failed,
      failedSamples: queue.failedSamples,
    };
  },
});

/** Recompute precomputed `related` links for all documentEmbeddings after a cold backfill (zero OpenAI calls). */
export const refreshRelatedAll = internalAction({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx): Promise<{ updated: number }> => {
    let updated = 0;
    let cursor: string | null = null;
    let isDone = false;

    while (!isDone) {
      const page: {
        items: Array<{
          id: Id<"documentEmbeddings">;
          userId: string;
          sourceKey: string;
          embedding: number[];
        }>;
        isDone: boolean;
        continueCursor: string;
      } = await ctx.runQuery(internal.searchIndex.listDocEmbeddingsPage, {
        paginationOpts: { cursor, numItems: 20 },
      });

      const updates: Array<{
        id: Id<"documentEmbeddings">;
        related: Array<{
          sourceKey: string;
          collection: SearchCollection;
          articleId?: Id<"articles">;
          magazinePieceId?: Id<"magazinePieces">;
          magazineIssueNumber?: number;
          magazinePieceSlug?: string;
          title: string;
          sourceLabel?: string;
          score: number;
        }>;
      }> = [];

      for (const doc of page.items) {
        if (doc.embedding.length !== EMBEDDING_DIMENSIONS) {
          continue;
        }
        const neighbors = await ctx.vectorSearch(
          "documentEmbeddings",
          "by_embedding",
          {
            vector: doc.embedding,
            limit: 8,
            filter: (q) => q.eq("userId", doc.userId),
          },
        );
        const related =
          neighbors.length > 0
            ? await ctx.runQuery(internal.searchIndex.hydrateRelatedDocs, {
                userId: doc.userId,
                docIds: neighbors.map((n) => n._id),
                scores: neighbors.map((n) => n._score),
                excludeSourceKey: doc.sourceKey,
              })
            : [];
        updates.push({ id: doc.id, related });
      }

      if (updates.length > 0) {
        const count: number = await ctx.runMutation(
          internal.searchIndex.patchDocRelatedBatch,
          { updates },
        );
        updated += count;
      }

      isDone = page.isDone;
      cursor = page.continueCursor;
    }

    return { updated };
  },
});

const fusionExplainValidator = v.object({
  rrfRank: v.number(),
  baseScore: v.number(),
  topRankBonus: v.number(),
  totalRrfScore: v.number(),
  normalizedScore: v.number(),
  rerankScore: v.optional(v.number()),
  rrfWeight: v.optional(v.number()),
  contributions: v.array(
    v.object({
      source: v.union(v.literal("fts"), v.literal("vec")),
      queryType: v.union(
        v.literal("original"),
        v.literal("lex"),
        v.literal("vec"),
        v.literal("hyde"),
      ),
      query: v.string(),
      rank: v.number(),
      weight: v.number(),
      backendScore: v.number(),
      rrfContribution: v.number(),
    }),
  ),
});

const searchResultItemValidator = v.object({
  chunkId: v.string(),
  sourceKey: v.string(),
  collection: searchCollectionValidator,
  articleId: v.optional(v.id("articles")),
  magazinePieceId: v.optional(v.id("magazinePieces")),
  magazineIssueNumber: v.optional(v.number()),
  magazinePieceSlug: v.optional(v.string()),
  highlightId: v.optional(v.id("highlights")),
  title: v.string(),
  heading: v.optional(v.string()),
  author: v.optional(v.string()),
  sourceLabel: v.optional(v.string()),
  url: v.optional(v.string()),
  href: v.string(),
  snippet: v.string(),
  anchorText: v.string(),
  context: v.string(),
  score: v.number(),
  matchedChunkCount: v.number(),
  publishedAt: v.optional(v.number()),
  explain: v.optional(fusionExplainValidator),
});

function buildResultHref(item: {
  articleId?: Id<"articles">;
  magazineIssueNumber?: number;
  magazinePieceSlug?: string;
  anchorText?: string;
  highlightId?: Id<"highlights">;
}): string {
  if (item.articleId) {
    const base = `/read/${item.articleId}`;
    if (item.highlightId) {
      return `${base}?highlight=${encodeURIComponent(item.highlightId)}`;
    }
    return base;
  }
  if (typeof item.magazineIssueNumber === "number") {
    const query = item.highlightId
      ? `?highlight=${encodeURIComponent(item.highlightId)}`
      : "";
    const slug = item.magazinePieceSlug ? `#${item.magazinePieceSlug}` : "";
    return `/magazine/${item.magazineIssueNumber}${query}${slug}`;
  }
  return "/saved";
}

type SearchActionResultItem = {
  chunkId: string;
  sourceKey: string;
  collection: SearchCollection;
  articleId?: Id<"articles">;
  magazinePieceId?: Id<"magazinePieces">;
  magazineIssueNumber?: number;
  magazinePieceSlug?: string;
  highlightId?: Id<"highlights">;
  title: string;
  heading?: string;
  author?: string;
  sourceLabel?: string;
  url?: string;
  href: string;
  snippet: string;
  anchorText: string;
  context: string;
  score: number;
  matchedChunkCount: number;
  publishedAt?: number;
  explain?: FusionExplain;
};

type SearchActionResponse = {
  results: SearchActionResultItem[];
  usedVector: boolean;
  fallbackUsed: boolean;
};

/**
 * QMD-adapted hybrid search action:
 * - Accepts a raw `query` (runs both lexical BM25 + vector at 2x weight)
 *   and/or typed `searches` (`lex` -> BM25 only, `vec` & `hyde` -> vector only).
 * - Fuses ranked lists via RRF (k=60) + top-rank bonus (+0.05/#1, +0.02/#2-3).
 * - Hydrates top results with live provenance context strings & matched snippets.
 */
export const search = action({
  args: {
    query: v.optional(v.string()),
    searches: v.optional(v.array(searchSubQueryValidator)),
    collections: v.optional(v.array(searchCollectionValidator)),
    mode: v.optional(v.union(v.literal("fast"), v.literal("hybrid"))),
    limit: v.optional(v.number()),
    minScore: v.optional(v.number()),
    collapseBySource: v.optional(v.boolean()),
    explain: v.optional(v.boolean()),
  },
  returns: v.object({
    results: v.array(searchResultItemValidator),
    usedVector: v.boolean(),
    fallbackUsed: v.boolean(),
  }),
  handler: async (ctx, args): Promise<SearchActionResponse> => {
    const userId = await requireUserId(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? 8, 24));
    const minScore = Math.max(0, Math.min(args.minScore ?? 0, 1));
    const shouldCollapse = args.collapseBySource !== false;
    const collections = args.collections?.length
      ? Array.from(new Set(args.collections))
      : undefined;

    const rawQuery = args.query?.trim() ?? "";
    const typedSubQueries: TypedSubQuery[] = (args.searches ?? [])
      .map((entry) => ({
        type: entry.type,
        query: entry.query.trim(),
      }))
      .filter((entry) => entry.query.length > 0)
      .slice(0, 8);

    if (!rawQuery && typedSubQueries.length === 0) {
      return { results: [], usedVector: false, fallbackUsed: false };
    }

    type LexSpec = {
      query: string;
      queryType: "original" | "lex";
      weight: number;
    };
    type VecSpec = {
      query: string;
      queryType: "original" | "vec" | "hyde";
      weight: number;
    };

    const lexSpecs: LexSpec[] = [];
    const vecSpecs: VecSpec[] = [];

    if (rawQuery) {
      lexSpecs.push({
        query: rawQuery,
        queryType: "original",
        weight: ORIGINAL_QUERY_WEIGHT,
      });
      vecSpecs.push({
        query: rawQuery,
        queryType: "original",
        weight: ORIGINAL_QUERY_WEIGHT,
      });
    }

    for (let i = 0; i < typedSubQueries.length; i += 1) {
      const sub = typedSubQueries[i]!;
      const weight =
        !rawQuery && i === 0 ? ORIGINAL_QUERY_WEIGHT : EXPANDED_QUERY_WEIGHT;
      if (sub.type === "lex") {
        lexSpecs.push({ query: sub.query, queryType: "lex", weight });
      } else {
        vecSpecs.push({ query: sub.query, queryType: sub.type, weight });
      }
    }

    // If caller sent only vec/hyde sub-queries without lex, also run the first as lexical
    // so exact names/acronyms still get BM25 protection unless pure vector was intended.
    if (lexSpecs.length === 0 && vecSpecs.length > 0) {
      lexSpecs.push({
        query: vecSpecs[0]!.query,
        queryType: "lex",
        weight: EXPANDED_QUERY_WEIGHT,
      });
    }

    const candidateLimit = Math.max(
      args.mode === "fast" ? 16 : VECTOR_CANDIDATE_LIMIT,
      limit * 3,
    );
    const lexCandidateLimit = Math.max(
      args.mode === "fast" ? 16 : LEXICAL_CANDIDATE_LIMIT,
      limit * 3,
    );

    const apiKey = env.OPENAI_API_KEY?.trim();
    let usedVector = false;

    const [lexResults, vecResults] = await Promise.all([
      Promise.all(
        lexSpecs.map(async (spec) => {
          const hits = await ctx.runQuery(
            internal.searchIndex.lexicalSearchChunks,
            {
              userId,
              query: spec.query,
              ...(collections ? { collections } : {}),
              limit: lexCandidateLimit,
            },
          );
          return { spec, hits };
        }),
      ),
      (async () => {
        if (!apiKey || vecSpecs.length === 0) {
          return [];
        }
        try {
          const queryVectors = await embedTexts(
            apiKey,
            vecSpecs.map((spec) => spec.query),
          );
          usedVector = queryVectors.length === vecSpecs.length;
          if (!usedVector) {
            return [];
          }
          return await Promise.all(
            vecSpecs.map(async (spec, idx) => {
              const rawHits = await runChunkVectorSearch(ctx, {
                userId,
                vector: queryVectors[idx]!,
                ...(collections ? { collections } : {}),
                limit: candidateLimit,
              });
              return { spec, rawHits };
            }),
          );
        } catch (error) {
          console.warn(
            "Vector search degraded to lexical fallback:",
            error instanceof Error ? error.message : "unknown error",
          );
          return [];
        }
      })(),
    ]);

    // Hydrate sourceKeys for vector hits in one query so RRF/collapsing has exact sourceKey values.
    const vectorChunkIds = Array.from(
      new Set(vecResults.flatMap((group) => group.rawHits.map((h) => h._id))),
    );
    const sourceKeyByChunkId = new Map<string, string>();
    for (const group of lexResults) {
      for (const hit of group.hits) {
        sourceKeyByChunkId.set(hit.id, hit.sourceKey);
      }
    }
    const missingKeyIds = vectorChunkIds.filter(
      (id) => !sourceKeyByChunkId.has(id),
    );
    if (missingKeyIds.length > 0) {
      const resolved = await ctx.runQuery(
        internal.searchIndex.hydrateChunkKeys,
        {
          userId,
          chunkIds: missingKeyIds,
        },
      );
      for (const row of resolved) {
        sourceKeyByChunkId.set(row.id, row.sourceKey);
      }
    }

    const rankedLists: RankedListInput[] = [];

    for (const group of lexResults) {
      if (group.hits.length === 0) {
        continue;
      }
      rankedLists.push({
        source: "fts",
        queryType: group.spec.queryType,
        query: group.spec.query,
        weight: group.spec.weight,
        items: group.hits.map((hit, rank) => ({
          id: hit.id,
          sourceKey: hit.sourceKey,
          rank,
          backendScore: 1 / (rank + 1),
        })),
      });
    }

    for (const group of vecResults) {
      const items = group.rawHits
        .map((hit, rank) => {
          const sourceKey = sourceKeyByChunkId.get(hit._id);
          if (!sourceKey) {
            return null;
          }
          return {
            id: hit._id,
            sourceKey,
            rank,
            backendScore: hit._score,
          };
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

      if (items.length === 0) {
        continue;
      }
      rankedLists.push({
        source: "vec",
        queryType: group.spec.queryType,
        query: group.spec.query,
        weight: group.spec.weight,
        items,
      });
    }

    let fused = fuseRankedLists(rankedLists);
    if (shouldCollapse) {
      fused = collapseBySource(fused, 1);
    }
    if (minScore > 0) {
      fused = fused.filter((item) => item.score >= minScore);
    }

    const topFused = fused.slice(0, limit);

    // Graceful fallback before initial backfill finishes: search article titles/excerpts directly.
    if (topFused.length === 0) {
      const fallbackQuery = rawQuery || typedSubQueries[0]?.query || "";
      const fallbackMatches = fallbackQuery
        ? await ctx.runQuery(internal.searchIndex.unindexedTitleFallback, {
            userId,
            query: fallbackQuery,
            limit,
          })
        : [];
      const filteredFallback = collections
        ? fallbackMatches.filter((m) => collections.includes(m.collection))
        : fallbackMatches;

      return {
        results: filteredFallback.map((match) => ({
          chunkId: `fallback:${match.articleId}`,
          sourceKey: `article:${match.articleId}`,
          collection: match.collection,
          articleId: match.articleId,
          title: match.title,
          ...(match.author ? { author: match.author } : {}),
          ...(match.sourceLabel ? { sourceLabel: match.sourceLabel } : {}),
          url: match.url,
          href: `/read/${match.articleId}`,
          snippet: match.excerpt ?? match.title,
          anchorText: match.title,
          context: formatProvenanceContext({
            collection: match.collection,
            sourceLabel: match.sourceLabel,
            author: match.author,
          }),
          score: 0.5,
          matchedChunkCount: 1,
          ...(match.publishedAt !== undefined
            ? { publishedAt: match.publishedAt }
            : {}),
        })),
        usedVector,
        fallbackUsed: filteredFallback.length > 0,
      };
    }

    const hydrated = await ctx.runQuery(internal.searchIndex.hydrateChunks, {
      userId,
      chunkIds: topFused.map((item) => item.id as Id<"searchChunks">),
    });
    const byId = new Map(hydrated.map((row) => [row.id, row]));
    const snippetQueries = [
      ...(rawQuery ? [rawQuery] : []),
      ...typedSubQueries.map((s) => s.query),
    ];

    const results = topFused
      .map((fusedItem) => {
        const chunk = byId.get(fusedItem.id as Id<"searchChunks">);
        if (!chunk) {
          return null;
        }
        const context = formatProvenanceContext({
          collection: chunk.collection,
          sourceLabel: chunk.sourceLabel,
          author: chunk.author,
          heading: chunk.heading,
          readProgress: chunk.readProgress,
          highlightCount: chunk.highlightCount,
          highlightColor: chunk.highlightColor,
          briefFormat: chunk.briefFormat,
          magazineIssueNumber: chunk.magazineIssueNumber,
        });
        return {
          chunkId: chunk.id,
          sourceKey: chunk.sourceKey,
          collection: chunk.collection,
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
          title: chunk.title,
          ...(chunk.heading ? { heading: chunk.heading } : {}),
          ...(chunk.author ? { author: chunk.author } : {}),
          ...(chunk.sourceLabel ? { sourceLabel: chunk.sourceLabel } : {}),
          ...(chunk.url ? { url: chunk.url } : {}),
          href: buildResultHref({
            articleId: chunk.articleId,
            magazineIssueNumber: chunk.magazineIssueNumber,
            magazinePieceSlug: chunk.magazinePieceSlug,
            anchorText: chunk.anchorText,
            highlightId: chunk.highlightId,
          }),
          snippet: extractSearchSnippet(chunk.text, snippetQueries, 220),
          anchorText: chunk.anchorText,
          context,
          score: fusedItem.score,
          matchedChunkCount: fusedItem.matchedChunkCount,
          ...(chunk.publishedAt !== undefined
            ? { publishedAt: chunk.publishedAt }
            : {}),
          ...(args.explain ? { explain: fusedItem.explain } : {}),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    return {
      results,
      usedVector,
      fallbackUsed: false,
    };
  },
});

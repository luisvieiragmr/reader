import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { promoteArticleToSaved, upsertArticle } from "./articles";
import { requireUserId } from "./lib/auth";
import { findVote } from "./lib/validators";
import { touchUserActivity } from "./settings";
import { MAX_FINDS } from "../shared/article-links";
import { normalizeSourceUrl } from "../shared/settings";

const LIST_FETCH_LIMIT = 60;
const DEDUP_LIMIT = 200;
const AFFINITY_LIMIT = 200;
const FINISHED_PROGRESS = 80;
const DAY_MS = 24 * 60 * 60 * 1000;
const DISPLAY_HALF_LIFE_DAYS = 3;
const RECENT_READ_WINDOW_MS = 30 * DAY_MS;
const TASTE_DECAY_HALF_LIFE_DAYS = 45;
const MAX_HIGHLIGHT_ANCHORS = 12;
const MAX_DOC_ANCHORS = 16;
const MAX_DISMISSED_FINDS = 16;
const MAX_VOTED_FINDS = 20;
const VOTE_WINDOW_MS = 45 * DAY_MS;
const MAX_DISMISSED_BRIEFS = 6;

const findSummary = v.object({
  vote: v.optional(findVote),
  _id: v.id("finds"),
  url: v.string(),
  title: v.string(),
  host: v.string(),
  excerpt: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  imageUrl: v.optional(v.string()),
  articleId: v.optional(v.id("articles")),
  score: v.optional(v.number()),
  discoveryKind: v.optional(v.union(v.literal("core"), v.literal("adjacent"))),
  discoveryNote: v.optional(v.string()),
  status: v.union(
    v.literal("new"),
    v.literal("saved"),
    v.literal("dismissed"),
  ),
});

export const list = query({
  args: {},
  returns: v.array(findSummary),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("finds")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "new"),
      )
      .order("desc")
      .take(LIST_FETCH_LIMIT);
    const anchorTime = rows.reduce(
      (max, row) => Math.max(max, row.publishedAt ?? row._creationTime),
      0,
    );
    const displayScore = (row: (typeof rows)[number]) => {
      if (row.score === undefined) {
        return -Infinity;
      }
      const itemTime = row.publishedAt ?? row._creationTime;
      const ageDays = Math.max(0, (anchorTime - itemTime) / DAY_MS);
      return row.score * Math.pow(0.5, ageDays / DISPLAY_HALF_LIFE_DAYS);
    };
    rows.sort((a, b) => {
      const scoreA = displayScore(a);
      const scoreB = displayScore(b);
      if (scoreA !== scoreB) {
        return scoreB - scoreA;
      }
      const pubA = a.publishedAt ?? 0;
      const pubB = b.publishedAt ?? 0;
      if (pubA !== pubB) {
        return pubB - pubA;
      }
      return b._creationTime - a._creationTime;
    });
    return rows.slice(0, MAX_FINDS).map((row) => ({
      vote: row.vote,
      _id: row._id,
      url: row.url,
      title: row.title,
      host: row.host,
      excerpt: row.excerpt,
      publishedAt: row.publishedAt,
      imageUrl: row.imageUrl,
      articleId: row.articleId,
      ...(row.score !== undefined ? { score: row.score } : {}),
      ...(row.discoveryKind !== undefined
        ? { discoveryKind: row.discoveryKind }
        : {}),
      ...(row.discoveryNote !== undefined
        ? { discoveryNote: row.discoveryNote }
        : {}),
      status: row.status,
    }));
  },
});

export const setVote = mutation({
  args: { id: v.id("finds"), vote: v.union(findVote, v.null()) },
  returns: v.union(v.id("articles"), v.null()),
  handler: async (ctx, { id, vote }) => {
    const userId = await requireUserId(ctx);
    const find = await ctx.db.get("finds", id);
    if (!find || find.userId !== userId || find.status === "dismissed") {
      throw new ConvexError("Find not found.");
    }
    if ((find.vote ?? null) !== vote) {
      const now = Date.now();
      await ctx.db.patch("finds", id, {
        vote: vote ?? undefined,
        votedAt: vote ? now : undefined,
      });
      await touchUserActivity(ctx, userId, now);
    }
    return find.articleId ?? null;
  },
});

export const dismiss = mutation({
  args: { id: v.id("finds") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("finds", args.id);
    if (!row || row.userId !== userId) {
      throw new ConvexError("Find not found.");
    }
    await ctx.db.patch("finds", row._id, { status: "dismissed" });
    await touchUserActivity(ctx, userId, Date.now());
    return null;
  },
});

export const save = mutation({
  args: {
    id: v.id("finds"),
    articleId: v.optional(v.id("articles")),
  },
  returns: v.object({
    articleId: v.union(v.id("articles"), v.null()),
    needsFetch: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("finds", args.id);
    if (!row || row.userId !== userId) {
      throw new ConvexError("Find not found.");
    }
    const targetArticleId = args.articleId ?? row.articleId;
    if (targetArticleId) {
      const promoted = await promoteArticleToSaved(ctx, userId, targetArticleId);
      if (promoted) {
        await ctx.db.patch("finds", row._id, {
          status: "saved",
          articleId: promoted,
        });
        return { articleId: promoted, needsFetch: false };
      }
    }
    const existingArticle = await ctx.db
      .query("articles")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", userId).eq("url", row.url),
      )
      .unique();
    if (existingArticle) {
      const promoted = await promoteArticleToSaved(
        ctx,
        userId,
        existingArticle._id,
      );
      if (promoted) {
        await ctx.db.patch("finds", row._id, {
          status: "saved",
          articleId: promoted,
        });
        return { articleId: promoted, needsFetch: false };
      }
    }
    return { articleId: null, needsFetch: true };
  },
});

async function loadKnownUrls(ctx: QueryCtx, userId: string): Promise<string[]> {
  // Query only saved/bookmark/legacy origins instead of scanning `by_user` (mostly `found` articles already in `finds`).
  const [finds, savedArticles, bookmarkArticles, legacyArticles] =
    await Promise.all([
      ctx.db
        .query("finds")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(DEDUP_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "saved"),
        )
        .order("desc")
        .take(DEDUP_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "bookmark"),
        )
        .order("desc")
        .take(DEDUP_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", undefined),
        )
        .order("desc")
        .take(50),
    ]);
  const urls = new Set<string>();
  for (const row of finds) {
    const normalized = normalizeSourceUrl(row.url);
    urls.add(normalized.ok ? normalized.source.url : row.url);
  }
  for (const row of [...savedArticles, ...bookmarkArticles, ...legacyArticles]) {
    const normalized = normalizeSourceUrl(row.url);
    if (normalized.ok) {
      urls.add(normalized.source.url);
    }
  }
  return [...urls];
}

export const knownUrls = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await loadKnownUrls(ctx, userId);
  },
});

export const knownUrlsForUser = internalQuery({
  args: { userId: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    return await loadKnownUrls(ctx, args.userId);
  },
});

async function computeHostAffinity(
  ctx: QueryCtx,
  userId: string,
): Promise<Record<string, number>> {
  const [finds, engagements] = await Promise.all([
    ctx.db
      .query("finds")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(AFFINITY_LIMIT),
    ctx.db
      .query("engagement")
      .withIndex("by_user_and_article", (q) => q.eq("userId", userId))
      .order("desc")
      .take(AFFINITY_LIMIT),
  ]);
  const scores: Record<string, number> = {};
  const addScore = (host: string, delta: number) => {
    const clean = host.toLowerCase().replace(/^www\./, "").trim();
    if (!clean || clean.startsWith("$") || clean.startsWith("_")) {
      return;
    }
    scores[clean] = (scores[clean] ?? 0) + delta;
  };
  for (const find of finds) {
    if (find.status === "saved") {
      addScore(find.host, 1);
    } else if (find.status === "dismissed") {
      addScore(find.host, -1);
    }
  }
  for (const row of engagements) {
    if (row.maxProgress < FINISHED_PROGRESS) {
      continue;
    }
    if (row.isBrief === true) {
      continue;
    }
    if (row.host) {
      addScore(row.host, 1.5);
      continue;
    }
    if (row.isBrief === false) {
      continue;
    }
    // Fallback for un-migrated engagement rows without denormalized `host`/`isBrief`.
    const article = await ctx.db.get("articles", row.articleId);
    if (!article || article.userId !== userId || article.origin === "brief") {
      continue;
    }
    const normalized = normalizeSourceUrl(article.url);
    if (normalized.ok) {
      addScore(normalized.source.host, 1.5);
    }
  }
  return scores;
}

export const hostAffinity = query({
  args: {},
  returns: v.record(v.string(), v.number()),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await computeHostAffinity(ctx, userId);
  },
});

export const hostAffinityForUser = internalQuery({
  args: { userId: v.string() },
  returns: v.record(v.string(), v.number()),
  handler: async (ctx, args) => {
    return await computeHostAffinity(ctx, args.userId);
  },
});

const tasteAnchorValidator = v.object({
  id: v.string(),
  kind: v.union(
    v.literal("highlight"),
    v.literal("finished"),
    v.literal("saved"),
  ),
  title: v.string(),
  weight: v.number(),
  embedding: v.array(v.float64()),
  createdAt: v.number(),
  isRecentRead: v.boolean(),
});

const negativeAnchorValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("dismissed_find"), v.literal("dismissed_brief")),
  text: v.optional(v.string()),
  embedding: v.optional(v.array(v.float64())),
});

const tasteProfileResult = v.object({
  findVotes: v.array(v.object({ text: v.string(), vote: findVote })),
  positiveAnchors: v.array(tasteAnchorValidator),
  negativeAnchors: v.array(negativeAnchorValidator),
});

function recencyWeight(baseWeight: number, timestamp: number, now: number): number {
  const ageDays = Math.max(0, (now - timestamp) / DAY_MS);
  const decay = Math.pow(0.5, ageDays / TASTE_DECAY_HALF_LIFE_DAYS);
  const factor = 0.65 + 0.35 * decay;
  return Math.round(baseWeight * factor * 1000) / 1000;
}

async function loadTasteProfile(
  ctx: QueryCtx,
  userId: string,
  now: number,
) {
  const [
    highlightChunks,
    engagements,
    savedDocs,
    bookmarkDocs,
    dismissedFinds,
    recentBriefRuns,
    votedFinds,
  ] = await Promise.all([
    ctx.db
      .query("searchChunks")
      .withIndex("by_user_and_collection", (q) =>
        q.eq("userId", userId).eq("collection", "highlight"),
      )
      .order("desc")
      .take(24),
    ctx.db
      .query("engagement")
      .withIndex("by_user_and_article", (q) => q.eq("userId", userId))
      .order("desc")
      .take(40),
    ctx.db
      .query("documentEmbeddings")
      .withIndex("by_user_and_collection", (q) =>
        q.eq("userId", userId).eq("collection", "saved"),
      )
      .order("desc")
      .take(20),
    ctx.db
      .query("documentEmbeddings")
      .withIndex("by_user_and_collection", (q) =>
        q.eq("userId", userId).eq("collection", "bookmark"),
      )
      .order("desc")
      .take(15),
    ctx.db
      .query("finds")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "dismissed"),
      )
      .order("desc")
      .take(MAX_DISMISSED_FINDS),
    ctx.db
      .query("researchRuns")
      .withIndex("by_user_and_to", (q) => q.eq("userId", userId))
      .order("desc")
      .take(30),
    ctx.db
      .query("finds")
      .withIndex("by_user_and_votedAt", (q) =>
        q.eq("userId", userId).gt("votedAt", now - VOTE_WINDOW_MS),
      )
      .order("desc")
      .take(MAX_VOTED_FINDS * 2),
  ]);

  const positiveAnchors: Array<{
    id: string;
    kind: "highlight" | "finished" | "saved";
    title: string;
    weight: number;
    embedding: number[];
    createdAt: number;
    isRecentRead: boolean;
  }> = [];

  // 1. Highlight chunks (strongest explicit taste signal).
  const seenHighlightIds = new Set<string>();
  for (const chunk of highlightChunks) {
    if (positiveAnchors.length >= MAX_HIGHLIGHT_ANCHORS) {
      break;
    }
    if (chunk.embedding.length === 0 || seenHighlightIds.has(chunk.sourceKey)) {
      continue;
    }
    seenHighlightIds.add(chunk.sourceKey);
    const createdAt = chunk.publishedAt ?? chunk._creationTime;
    positiveAnchors.push({
      id: chunk.sourceKey,
      kind: "highlight",
      title: chunk.title,
      weight: recencyWeight(1.25, createdAt, now),
      embedding: chunk.embedding,
      createdAt,
      isRecentRead: now - chunk._creationTime <= RECENT_READ_WINDOW_MS,
    });
  }

  // 2. Finished reads (prioritized over merely saved items).
  const seenDocKeys = new Set<string>();
  let docAnchorCount = 0;
  const finishedEngagements = engagements
    .filter((row) => row.maxProgress >= FINISHED_PROGRESS)
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
    .slice(0, MAX_DOC_ANCHORS);

  const finishedDocs = await Promise.all(
    finishedEngagements.map(async (eng) => {
      const doc = await ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_articleId", (q) =>
          q.eq("userId", userId).eq("articleId", eng.articleId),
        )
        .unique();
      return doc ? { doc, lastOpenedAt: eng.lastOpenedAt } : null;
    }),
  );

  for (const entry of finishedDocs) {
    if (!entry || docAnchorCount >= MAX_DOC_ANCHORS) {
      continue;
    }
    const { doc, lastOpenedAt } = entry;
    if (
      doc.collection === "brief" ||
      doc.embedding.length === 0 ||
      seenDocKeys.has(doc.sourceKey)
    ) {
      continue;
    }
    seenDocKeys.add(doc.sourceKey);
    docAnchorCount += 1;
    positiveAnchors.push({
      id: doc.sourceKey,
      kind: "finished",
      title: doc.title,
      weight: recencyWeight(1.15, lastOpenedAt, now),
      embedding: doc.embedding,
      createdAt: lastOpenedAt,
      isRecentRead: now - lastOpenedAt <= RECENT_READ_WINDOW_MS,
    });
  }

  // 3. Recent saved articles & bookmarks.
  const remainingDocs = [...savedDocs, ...bookmarkDocs].sort(
    (a, b) => b.indexedAt - a.indexedAt,
  );
  for (const doc of remainingDocs) {
    if (docAnchorCount >= MAX_DOC_ANCHORS) {
      break;
    }
    if (doc.embedding.length === 0 || seenDocKeys.has(doc.sourceKey)) {
      continue;
    }
    seenDocKeys.add(doc.sourceKey);
    docAnchorCount += 1;
    const createdAt = doc.publishedAt ?? doc.indexedAt;
    positiveAnchors.push({
      id: doc.sourceKey,
      kind: "saved",
      title: doc.title,
      weight: recencyWeight(0.95, doc.indexedAt, now),
      embedding: doc.embedding,
      createdAt,
      isRecentRead:
        now - doc.indexedAt <= RECENT_READ_WINDOW_MS ||
        now - doc._creationTime <= RECENT_READ_WINDOW_MS,
    });
  }

  // 4. Negative feedback: dismissed finds + dismissed research briefs.
  const negativeAnchors: Array<{
    id: string;
    kind: "dismissed_find" | "dismissed_brief";
    text?: string;
    embedding?: number[];
  }> = [];

  for (const find of dismissedFinds) {
    const text = [find.title, find.excerpt].filter(Boolean).join(" — ").trim();
    if (!text) {
      continue;
    }
    negativeAnchors.push({
      id: `find:${find._id}`,
      kind: "dismissed_find",
      text: text.slice(0, 260),
    });
  }

  const dismissedBriefs = recentBriefRuns
    .filter((run) => run.feedback === "dismissed")
    .slice(0, MAX_DISMISSED_BRIEFS);

  const briefEmbeddings = await Promise.all(
    dismissedBriefs.map(async (run) => {
      if (!run.articleId) {
        return { run, embedding: undefined as number[] | undefined };
      }
      const doc = await ctx.db
        .query("documentEmbeddings")
        .withIndex("by_user_and_articleId", (q) =>
          q.eq("userId", userId).eq("articleId", run.articleId),
        )
        .unique();
      return {
        run,
        embedding: doc && doc.embedding.length > 0 ? doc.embedding : undefined,
      };
    }),
  );

  for (const { run, embedding } of briefEmbeddings) {
    if (embedding) {
      negativeAnchors.push({
        id: `brief:${run._id}`,
        kind: "dismissed_brief",
        embedding,
      });
    } else if (run.subject?.trim()) {
      negativeAnchors.push({
        id: `brief:${run._id}`,
        kind: "dismissed_brief",
        text: run.subject.trim().slice(0, 200),
      });
    }
  }

  return {
    findVotes: votedFinds
      .flatMap((find) => {
        if (!find.vote || find.status === "dismissed") return [];
        const text = [find.title, find.excerpt].filter(Boolean).join(" — ").trim();
        return text ? [{ vote: find.vote, text: text.slice(0, 400) }] : [];
      })
      .slice(0, MAX_VOTED_FINDS),
    positiveAnchors,
    negativeAnchors,
  };
}

export const tasteProfile = query({
  args: { now: v.number() },
  returns: tasteProfileResult,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await loadTasteProfile(ctx, userId, args.now);
  },
});

export const tasteProfileForUser = internalQuery({
  args: { userId: v.string(), now: v.number() },
  returns: tasteProfileResult,
  handler: async (ctx, args) => {
    return await loadTasteProfile(ctx, args.userId, args.now);
  },
});

const findItem = v.object({
  url: v.string(),
  title: v.string(),
  excerpt: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  score: v.optional(v.number()),
});

type FindItem = {
  url: string;
  title: string;
  excerpt?: string;
  publishedAt?: number;
  score?: number;
};

async function storeFinds(
  ctx: MutationCtx,
  userId: string,
  items: FindItem[],
): Promise<{ added: number }> {
  if (items.length > MAX_FINDS) {
    throw new ConvexError(`Save at most ${MAX_FINDS} articles at a time.`);
  }

  let added = 0;
  for (const item of items) {
    const normalized = normalizeSourceUrl(item.url);
    if (!normalized.ok) {
      continue;
    }
    const existing = await ctx.db
      .query("finds")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", userId).eq("url", normalized.source.url),
      )
      .unique();
    if (existing) {
      continue;
    }
    const title = item.title.replace(/\s+/g, " ").trim().slice(0, 180);
    await ctx.db.insert("finds", {
      userId,
      url: normalized.source.url,
      host: normalized.source.host,
      title: title || normalized.source.host,
      excerpt: item.excerpt?.replace(/\s+/g, " ").trim().slice(0, 240) || undefined,
      publishedAt: item.publishedAt,
      ...(item.score !== undefined ? { score: item.score } : {}),
      status: "new",
    });
    added += 1;
  }
  return { added };
}

export const store = mutation({
  args: { items: v.array(findItem) },
  returns: v.object({ added: v.number() }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await storeFinds(ctx, userId, args.items);
  },
});

const extractedArticle = v.object({
  url: v.string(),
  title: v.string(),
  author: v.optional(v.string()),
  source: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  excerpt: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  bodyHtml: v.string(),
  wordCount: v.number(),
  score: v.optional(v.number()),
  discoveryKind: v.optional(v.union(v.literal("core"), v.literal("adjacent"))),
  discoveryNote: v.optional(v.string()),
});

type ExtractedArticleFields = {
  url: string;
  title: string;
  author?: string;
  source?: string;
  publishedAt?: number;
  excerpt?: string;
  imageUrl?: string;
  bodyHtml: string;
  wordCount: number;
  score?: number;
  discoveryKind?: "core" | "adjacent";
  discoveryNote?: string;
};

async function pendingUrls(ctx: QueryCtx | MutationCtx, userId: string) {
  const rows = await ctx.db
    .query("finds")
    .withIndex("by_user_and_status", (q) =>
      q.eq("userId", userId).eq("status", "new"),
    )
    .order("desc")
    .take(MAX_FINDS);
  return rows.filter((row) => row.articleId === undefined).map((row) => row.url);
}

export const pending = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await pendingUrls(ctx, userId);
  },
});

export const pendingForUser = internalQuery({
  args: { userId: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    return await pendingUrls(ctx, args.userId);
  },
});

async function storeExtractedFind(
  ctx: MutationCtx,
  userId: string,
  article: ExtractedArticleFields,
): Promise<{ added: boolean; articleId: Id<"articles"> | null }> {
  const normalized = normalizeSourceUrl(article.url);
  if (!normalized.ok) {
    throw new ConvexError(normalized.error);
  }
  const existing = await ctx.db
    .query("finds")
    .withIndex("by_user_and_url", (q) =>
      q.eq("userId", userId).eq("url", normalized.source.url),
    )
    .unique();
  if (existing && existing.status !== "new") {
    return { added: false, articleId: existing.articleId ?? null };
  }
  const existingArticle = await ctx.db
    .query("articles")
    .withIndex("by_user_and_url", (q) =>
      q.eq("userId", userId).eq("url", normalized.source.url),
    )
    .unique();
  const { score, discoveryKind, discoveryNote, ...articleFields } = article;
  const articleId =
    existingArticle && existingArticle.origin !== "found"
      ? existingArticle._id
      : await upsertArticle(
          ctx,
          userId,
          { ...articleFields, url: normalized.source.url },
          "found",
        );
  const title = article.title.replace(/\s+/g, " ").trim().slice(0, 180);
  const excerpt =
    article.excerpt?.replace(/\s+/g, " ").trim().slice(0, 240) || undefined;
  const cleanNote = discoveryNote?.replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
  const display = {
    articleId,
    title: title || normalized.source.host,
    ...(excerpt ? { excerpt } : {}),
    ...(article.imageUrl ? { imageUrl: article.imageUrl } : {}),
    ...(article.publishedAt !== undefined
      ? { publishedAt: article.publishedAt }
      : {}),
    ...(score !== undefined ? { score } : {}),
    ...(discoveryKind !== undefined ? { discoveryKind } : {}),
    ...(cleanNote ? { discoveryNote: cleanNote } : {}),
  };
  if (existing) {
    await ctx.db.patch("finds", existing._id, display);
    return { added: false, articleId };
  }
  await ctx.db.insert("finds", {
    userId,
    url: normalized.source.url,
    host: normalized.source.host,
    ...display,
    status: "new",
  });
  return { added: true, articleId };
}

export const storeExtracted = mutation({
  args: extractedArticle,
  returns: v.object({
    added: v.boolean(),
    articleId: v.union(v.id("articles"), v.null()),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await storeExtractedFind(ctx, userId, args);
  },
});

export const storeExtractedForUser = internalMutation({
  args: {
    userId: v.string(),
    article: extractedArticle,
  },
  returns: v.object({
    added: v.boolean(),
    articleId: v.union(v.id("articles"), v.null()),
  }),
  handler: async (ctx, args) => {
    return await storeExtractedFind(ctx, args.userId, args.article);
  },
});

/** Internal path. The public mutation never accepts a caller-supplied user id. */
export const storeForUser = internalMutation({
  args: {
    userId: v.string(),
    items: v.array(findItem),
  },
  returns: v.object({ added: v.number() }),
  handler: async (ctx, args) => {
    return await storeFinds(ctx, args.userId, args.items);
  },
});

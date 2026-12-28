import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { promoteArticleToSaved, upsertArticle } from "./articles";
import { requireUserId } from "./lib/auth";
import { touchUserActivity } from "./settings";
import { MAX_FINDS } from "../shared/article-links";
import { normalizeSourceUrl } from "../shared/settings";

const LIST_FETCH_LIMIT = 60;
const DEDUP_LIMIT = 200;
const AFFINITY_LIMIT = 200;
const FINISHED_PROGRESS = 80;
const DAY_MS = 24 * 60 * 60 * 1000;
const DISPLAY_HALF_LIFE_DAYS = 3;

const findSummary = v.object({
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
  const [finds, articles] = await Promise.all([
    ctx.db
      .query("finds")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(DEDUP_LIMIT),
    ctx.db
      .query("articles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(DEDUP_LIMIT),
  ]);
  const urls = new Set<string>();
  for (const row of finds) {
    const normalized = normalizeSourceUrl(row.url);
    urls.add(normalized.ok ? normalized.source.url : row.url);
  }
  for (const row of articles) {
    if (
      row.origin !== undefined &&
      row.origin !== "saved" &&
      row.origin !== "bookmark"
    ) {
      continue;
    }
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

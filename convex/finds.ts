import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { upsertArticle } from "./articles";
import { requireUserId } from "./lib/auth";
import { MAX_FINDS } from "../shared/article-links";
import { normalizeSourceUrl } from "../shared/settings";

const findSummary = v.object({
  _id: v.id("finds"),
  url: v.string(),
  title: v.string(),
  host: v.string(),
  excerpt: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  imageUrl: v.optional(v.string()),
  articleId: v.optional(v.id("articles")),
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
      .take(MAX_FINDS);
    return rows.map((row) => ({
      _id: row._id,
      url: row.url,
      title: row.title,
      host: row.host,
      excerpt: row.excerpt,
      publishedAt: row.publishedAt,
      imageUrl: row.imageUrl,
      articleId: row.articleId,
      status: row.status,
    }));
  },
});

const findItem = v.object({
  url: v.string(),
  title: v.string(),
  excerpt: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
});

type FindItem = {
  url: string;
  title: string;
  excerpt?: string;
  publishedAt?: number;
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
};

async function pendingUrls(ctx: QueryCtx | MutationCtx, userId: string) {
  const rows = await ctx.db
    .query("finds")
    .withIndex("by_user_and_status", (q) =>
      q.eq("userId", userId).eq("status", "new"),
    )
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
): Promise<{ added: boolean; articleId: Id<"articles"> }> {
  const normalized = normalizeSourceUrl(article.url);
  if (!normalized.ok) {
    throw new ConvexError(normalized.error);
  }
  const articleId = await upsertArticle(
    ctx,
    userId,
    { ...article, url: normalized.source.url },
    "found",
  );
  const title = article.title.replace(/\s+/g, " ").trim().slice(0, 180);
  const excerpt =
    article.excerpt?.replace(/\s+/g, " ").trim().slice(0, 240) || undefined;
  const display = {
    articleId,
    title: title || normalized.source.host,
    ...(excerpt ? { excerpt } : {}),
    ...(article.imageUrl ? { imageUrl: article.imageUrl } : {}),
    ...(article.publishedAt !== undefined
      ? { publishedAt: article.publishedAt }
      : {}),
  };
  const existing = await ctx.db
    .query("finds")
    .withIndex("by_user_and_url", (q) =>
      q.eq("userId", userId).eq("url", normalized.source.url),
    )
    .unique();
  if (existing) {
    if (existing.status !== "dismissed") {
      await ctx.db.patch("finds", existing._id, display);
    }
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
    articleId: v.id("articles"),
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
    articleId: v.id("articles"),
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

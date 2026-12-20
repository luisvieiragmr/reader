import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requireUserId } from "./lib/auth";

export const highlightColorValidator = v.union(
  v.literal("yellow"),
  v.literal("blue"),
  v.literal("green"),
  v.literal("pink"),
);

export const highlightDoc = v.object({
  _id: v.id("highlights"),
  _creationTime: v.number(),
  userId: v.string(),
  articleId: v.id("articles"),
  quote: v.string(),
  prefix: v.optional(v.string()),
  suffix: v.optional(v.string()),
  startOffset: v.number(),
  endOffset: v.number(),
  color: v.optional(highlightColorValidator),
  updatedAt: v.number(),
});

export const savedHighlightItem = v.object({
  _id: v.id("highlights"),
  _creationTime: v.number(),
  articleId: v.id("articles"),
  quote: v.string(),
  prefix: v.optional(v.string()),
  suffix: v.optional(v.string()),
  startOffset: v.number(),
  endOffset: v.number(),
  color: v.optional(highlightColorValidator),
  updatedAt: v.number(),
  articleTitle: v.string(),
  articleUrl: v.string(),
  articleSource: v.optional(v.string()),
  articleAuthor: v.optional(v.string()),
  articleImageUrl: v.optional(v.string()),
});

const MAX_QUOTE_LENGTH = 4000;
const MAX_CONTEXT_LENGTH = 96;
const DEFAULT_LIST_LIMIT = 150;
const MAX_LIST_LIMIT = 200;

function cleanOptionalContext(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.slice(0, MAX_CONTEXT_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
}

export const listByArticle = query({
  args: { articleId: v.id("articles") },
  returns: v.array(highlightDoc),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== userId) {
      return [];
    }
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user_and_article", (q) =>
        q.eq("userId", userId).eq("articleId", args.articleId),
      )
      .order("asc")
      .take(MAX_LIST_LIMIT);
    return rows.sort(
      (a, b) =>
        a.startOffset - b.startOffset || a._creationTime - b._creationTime,
    );
  },
});

export const list = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(savedHighlightItem),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const limit = Math.max(
      1,
      Math.min(Math.floor(args.limit ?? DEFAULT_LIST_LIMIT), MAX_LIST_LIMIT),
    );
    const rows = await ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(limit);

    const articleIds = new Set<Id<"articles">>();
    for (const row of rows) {
      articleIds.add(row.articleId);
    }

    const articleMap = new Map<Id<"articles">, Doc<"articles"> | null>();
    await Promise.all(
      Array.from(articleIds).map(async (articleId) => {
        const article = await ctx.db.get("articles", articleId);
        articleMap.set(
          articleId,
          article && article.userId === userId ? article : null,
        );
      }),
    );

    const results = [];
    for (const row of rows) {
      const article = articleMap.get(row.articleId);
      if (!article) {
        continue;
      }
      results.push({
        _id: row._id,
        _creationTime: row._creationTime,
        articleId: row.articleId,
        quote: row.quote,
        ...(row.prefix !== undefined ? { prefix: row.prefix } : {}),
        ...(row.suffix !== undefined ? { suffix: row.suffix } : {}),
        startOffset: row.startOffset,
        endOffset: row.endOffset,
        ...(row.color !== undefined ? { color: row.color } : {}),
        updatedAt: row.updatedAt,
        articleTitle: article.title,
        articleUrl: article.url,
        ...(article.source !== undefined ? { articleSource: article.source } : {}),
        ...(article.author !== undefined ? { articleAuthor: article.author } : {}),
        ...(article.imageUrl !== undefined
          ? { articleImageUrl: article.imageUrl }
          : {}),
      });
    }
    return results;
  },
});

export const create = mutation({
  args: {
    articleId: v.id("articles"),
    quote: v.string(),
    prefix: v.optional(v.string()),
    suffix: v.optional(v.string()),
    startOffset: v.number(),
    endOffset: v.number(),
    color: v.optional(highlightColorValidator),
  },
  returns: highlightDoc,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== userId) {
      throw new Error("Article not found");
    }

    const quote = args.quote.trim();
    if (!quote) {
      throw new Error("Highlight text cannot be empty.");
    }
    if (quote.length > MAX_QUOTE_LENGTH) {
      throw new Error(
        `Highlight must be ${MAX_QUOTE_LENGTH} characters or fewer.`,
      );
    }
    if (
      !Number.isInteger(args.startOffset) ||
      !Number.isInteger(args.endOffset) ||
      args.startOffset < 0 ||
      args.endOffset <= args.startOffset
    ) {
      throw new Error("Invalid highlight range.");
    }

    const prefix = cleanOptionalContext(args.prefix);
    const suffix = cleanOptionalContext(args.suffix);
    const color = args.color ?? "yellow";
    const now = Date.now();

    // Prevent exact duplicate highlight at the same span; update color if it already exists.
    const existingForArticle = await ctx.db
      .query("highlights")
      .withIndex("by_user_and_article", (q) =>
        q.eq("userId", userId).eq("articleId", args.articleId),
      )
      .take(MAX_LIST_LIMIT);
    const duplicate = existingForArticle.find(
      (item) =>
        item.startOffset === args.startOffset &&
        item.endOffset === args.endOffset &&
        item.quote === quote,
    );
    if (duplicate) {
      await ctx.db.patch("highlights", duplicate._id, {
        color,
        updatedAt: now,
      });
      const updated = await ctx.db.get("highlights", duplicate._id);
      if (!updated) {
        throw new Error("Highlight not found");
      }
      return updated;
    }

    const id = await ctx.db.insert("highlights", {
      userId,
      articleId: args.articleId,
      quote,
      ...(prefix !== undefined ? { prefix } : {}),
      ...(suffix !== undefined ? { suffix } : {}),
      startOffset: args.startOffset,
      endOffset: args.endOffset,
      color,
      updatedAt: now,
    });

    const created = await ctx.db.get("highlights", id);
    if (!created) {
      throw new Error("Could not create highlight.");
    }
    return created;
  },
});

export const update = mutation({
  args: {
    id: v.id("highlights"),
    color: highlightColorValidator,
  },
  returns: highlightDoc,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db.get("highlights", args.id);
    if (!existing || existing.userId !== userId) {
      throw new Error("Highlight not found");
    }

    await ctx.db.patch("highlights", existing._id, {
      color: args.color,
      updatedAt: Date.now(),
    });
    const updated = await ctx.db.get("highlights", existing._id);
    if (!updated) {
      throw new Error("Highlight not found");
    }
    return updated;
  },
});

export const remove = mutation({
  args: { id: v.id("highlights") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db.get("highlights", args.id);
    if (!existing || existing.userId !== userId) {
      return null;
    }
    await ctx.db.delete("highlights", existing._id);
    return null;
  },
});

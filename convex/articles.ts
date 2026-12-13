import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { recordSignal } from "./activity";
import { requireUserId } from "./lib/auth";
import { articleDoc, articleSummary } from "./lib/validators";
import type { Id } from "./_generated/dataModel";

export const saveFields = {
  url: v.string(),
  title: v.string(),
  author: v.optional(v.string()),
  source: v.optional(v.string()),
  publishedAt: v.optional(v.number()),
  excerpt: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  bodyHtml: v.string(),
  wordCount: v.number(),
};

type SaveFields = {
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

type Origin = "saved" | "found" | "brief";

export async function upsertArticle(
  ctx: MutationCtx,
  userId: string,
  args: SaveFields,
  origin: Origin,
): Promise<Id<"articles">> {
  const existing = await ctx.db
    .query("articles")
    .withIndex("by_user_and_url", (q) =>
      q.eq("userId", userId).eq("url", args.url),
    )
    .unique();

  if (existing) {
    const nextOrigin = mergeOrigin(existing.origin, origin);
    await ctx.db.patch("articles", existing._id, {
      title: args.title,
      author: args.author,
      source: args.source,
      publishedAt: args.publishedAt,
      excerpt: args.excerpt,
      imageUrl: args.imageUrl,
      bodyHtml: args.bodyHtml,
      wordCount: args.wordCount,
      origin: nextOrigin,
    });
    return existing._id;
  }

  return await ctx.db.insert("articles", {
    userId,
    ...args,
    origin,
  });
}

/** A manual save always wins. A find never pulls a saved or brief article back. */
function mergeOrigin(existing: Origin | undefined, incoming: Origin): Origin {
  if (incoming === "saved" || existing === undefined || existing === "saved") {
    return "saved";
  }
  if (incoming === "brief" || existing === "brief") {
    return "brief";
  }
  return "found";
}

function isSaved(origin: Origin | undefined) {
  return origin === undefined || origin === "saved";
}

function toSummary(row: {
  _id: Id<"articles">;
  _creationTime: number;
  userId?: string;
  url: string;
  title: string;
  author?: string;
  source?: string;
  publishedAt?: number;
  excerpt?: string;
  imageUrl?: string;
  wordCount: number;
}) {
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    userId: row.userId,
    url: row.url,
    title: row.title,
    author: row.author,
    source: row.source,
    publishedAt: row.publishedAt,
    excerpt: row.excerpt,
    imageUrl: row.imageUrl,
    wordCount: row.wordCount,
  };
}

export const list = query({
  args: {},
  returns: v.array(articleSummary),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("articles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(100);
    return rows.filter((row) => isSaved(row.origin)).map(toSummary);
  },
});

export const get = query({
  args: { id: v.id("articles") },
  returns: v.union(articleDoc, v.null()),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db.get("articles", args.id);
    if (!article || article.userId !== userId) {
      return null;
    }
    return article;
  },
});

export const getByUrl = query({
  args: { url: v.string() },
  returns: v.union(articleDoc, v.null()),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await ctx.db
      .query("articles")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", userId).eq("url", args.url),
      )
      .unique();
  },
});

export async function saveArticleForUser(
  ctx: MutationCtx,
  userId: string,
  article: SaveFields,
) {
  const id = await upsertArticle(ctx, userId, article, "saved");
  await recordSignal(ctx, {
    userId,
    articleId: id,
    saved: true,
    opens: 0,
    dwellMs: 0,
    maxProgress: 0,
    now: Date.now(),
  });
  return id;
}

export async function promoteArticleToSaved(
  ctx: MutationCtx,
  userId: string,
  articleId: Id<"articles">,
): Promise<Id<"articles"> | null> {
  const article = await ctx.db.get("articles", articleId);
  if (!article || article.userId !== userId) {
    return null;
  }
  if (article.origin !== "saved") {
    await ctx.db.patch("articles", article._id, { origin: "saved" });
  }
  await recordSignal(ctx, {
    userId,
    articleId: article._id,
    saved: true,
    opens: 0,
    dwellMs: 0,
    maxProgress: 0,
    now: Date.now(),
  });
  return article._id;
}

export const save = mutation({
  args: saveFields,
  returns: v.id("articles"),
  handler: async (ctx, args) =>
    saveArticleForUser(ctx, await requireUserId(ctx), args),
});

export const latestBrief = query({
  args: {},
  returns: v.union(articleSummary, v.null()),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [brief] = await ctx.db
      .query("articles")
      .withIndex("by_user_and_origin", (q) =>
        q.eq("userId", userId).eq("origin", "brief"),
      )
      .order("desc")
      .take(1);
    return brief ? toSummary(brief) : null;
  },
});

export const listBriefs = query({
  args: {},
  returns: v.array(articleSummary),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("articles")
      .withIndex("by_user_and_origin", (q) =>
        q.eq("userId", userId).eq("origin", "brief"),
      )
      .order("desc")
      .take(20);
    return rows.map(toSummary);
  },
});

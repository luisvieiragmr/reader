import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { clearSavedSignal, recordSignal } from "./activity";
import { enqueueLearningCandidate } from "./learning";
import {
  deleteArticleWithBody,
  readArticleBody,
  writeArticleBody,
} from "./lib/articleBodies";
import { requireUserId } from "./lib/auth";
import { articleDoc, articleSummary } from "./lib/validators";
import { enqueueIndexingJob } from "./searchIndex";
import { touchUserActivity } from "./settings";
import type { Doc, Id } from "./_generated/dataModel";
import { normalizeSourceUrl } from "../shared/settings";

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

type Origin = "saved" | "found" | "brief" | "bookmark";

export { deleteArticleWithBody, readArticleBody, writeArticleBody };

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

  const { bodyHtml, ...metaFields } = args;

  if (existing) {
    const nextOrigin = mergeOrigin(existing.origin, origin);
    await ctx.db.patch("articles", existing._id, {
      title: metaFields.title,
      author: metaFields.author,
      source: metaFields.source,
      publishedAt: metaFields.publishedAt,
      excerpt: metaFields.excerpt,
      imageUrl: metaFields.imageUrl,
      bodyHtml: undefined,
      wordCount: metaFields.wordCount,
      origin: nextOrigin,
    });
    await writeArticleBody(ctx, existing._id, bodyHtml);
    return existing._id;
  }

  const id = await ctx.db.insert("articles", {
    userId,
    ...metaFields,
    origin,
  });
  await writeArticleBody(ctx, id, bodyHtml);
  return id;
}

/** A manual save always wins. A find never pulls a saved, bookmark, or brief article back. */
function mergeOrigin(existing: Origin | undefined, incoming: Origin): Origin {
  if (incoming === "saved" || existing === undefined || existing === "saved") {
    return "saved";
  }
  if (incoming === "brief" || existing === "brief") {
    return "brief";
  }
  if (incoming === "bookmark" || existing === "bookmark") {
    return "bookmark";
  }
  return "found";
}

async function resolveArticleImageUrl(
  ctx: QueryCtx,
  row: Pick<Doc<"articles">, "imageUrl" | "introArtStorageId">,
): Promise<string | undefined> {
  if (row.introArtStorageId) {
    const signed = await ctx.storage.getUrl(row.introArtStorageId);
    if (signed) {
      return signed;
    }
  }
  return row.imageUrl;
}

async function resolveArticleDetail(ctx: QueryCtx, row: Doc<"articles">) {
  const [imageUrl, bodyHtml, find] = await Promise.all([
    resolveArticleImageUrl(ctx, row),
    readArticleBody(ctx, row),
    row.userId && row.origin !== "brief"
      ? findMatchingFind(ctx, row.userId, row.url, row._id)
      : null,
  ]);
  let briefVisuals:
    | Array<
        | {
            kind: "graphic";
            afterHeading: string;
            graphic: Extract<
              NonNullable<Doc<"articles">["briefVisuals"]>[number],
              { kind: "graphic" }
            >["graphic"];
          }
        | {
            kind: "plate";
            afterHeading: string;
            title: string;
            caption: string;
            alt: string;
            imageUrl: string;
          }
      >
    | undefined;

  if (row.briefVisuals && row.briefVisuals.length > 0) {
    const resolved = await Promise.all(
      row.briefVisuals.map(async (visual) => {
        if (visual.kind === "graphic") {
          return visual;
        }
        const signed = await ctx.storage.getUrl(visual.storageId);
        if (!signed) {
          return null;
        }
        return {
          kind: "plate" as const,
          afterHeading: visual.afterHeading,
          title: visual.title,
          caption: visual.caption,
          alt: visual.alt,
          imageUrl: signed,
        };
      }),
    );
    const filtered = resolved.filter(
      (item): item is NonNullable<typeof item> => item !== null,
    );
    if (filtered.length > 0) {
      briefVisuals = filtered;
    }
  }

  return {
    _id: row._id,
    ...(find && find.status !== "dismissed"
      ? { find: { id: find._id, vote: find.vote } }
      : {}),
    _creationTime: row._creationTime,
    ...(row.userId !== undefined ? { userId: row.userId } : {}),
    url: row.url,
    title: row.title,
    ...(row.author !== undefined ? { author: row.author } : {}),
    ...(row.source !== undefined ? { source: row.source } : {}),
    ...(row.publishedAt !== undefined ? { publishedAt: row.publishedAt } : {}),
    ...(row.excerpt !== undefined ? { excerpt: row.excerpt } : {}),
    ...(imageUrl !== undefined ? { imageUrl } : {}),
    ...(row.introArtAlt !== undefined ? { introArtAlt: row.introArtAlt } : {}),
    ...(row.briefAccent !== undefined ? { briefAccent: row.briefAccent } : {}),
    ...(briefVisuals !== undefined ? { briefVisuals } : {}),
    bodyHtml,
    wordCount: row.wordCount,
    ...(row.origin !== undefined ? { origin: row.origin } : {}),
  };
}

async function toSummary(ctx: QueryCtx, row: Doc<"articles">) {
  const imageUrl = await resolveArticleImageUrl(ctx, row);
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
    imageUrl,
    wordCount: row.wordCount,
  };
}

export const list = query({
  args: {},
  returns: v.array(articleSummary),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [savedRows, legacyRows] = await Promise.all([
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "saved"),
        )
        .order("desc")
        .take(100),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", undefined),
        )
        .order("desc")
        .take(100),
    ]);
    const sorted = [...savedRows, ...legacyRows]
      .sort((a, b) => b._creationTime - a._creationTime)
      .slice(0, 100);
    return await Promise.all(sorted.map((row) => toSummary(ctx, row)));
  },
});

export const listBookmarks = query({
  args: {},
  returns: v.array(articleSummary),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("articles")
      .withIndex("by_user_and_origin", (q) =>
        q.eq("userId", userId).eq("origin", "bookmark"),
      )
      .order("desc")
      .take(100);
    return await Promise.all(rows.map((row) => toSummary(ctx, row)));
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
    return await resolveArticleDetail(ctx, article);
  },
});

export const getByUrl = query({
  args: { url: v.string() },
  returns: v.union(articleDoc, v.null()),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db
      .query("articles")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", userId).eq("url", args.url),
      )
      .unique();
    return article ? await resolveArticleDetail(ctx, article) : null;
  },
});

export async function saveArticleForUser(
  ctx: MutationCtx,
  userId: string,
  article: SaveFields,
  origin: "saved" | "bookmark" = "saved",
) {
  const now = Date.now();
  const id = await upsertArticle(ctx, userId, article, origin);
  await recordSignal(ctx, {
    userId,
    articleId: id,
    saved: true,
    opens: 0,
    dwellMs: 0,
    maxProgress: 0,
    now,
  });
  if (origin === "saved") {
    await touchUserActivity(ctx, userId, now);
  }
  await enqueueLearningCandidate(ctx, {
    userId,
    articleId: id,
    reason: "saved",
    now,
  });
  await enqueueIndexingJob(ctx, {
    userId,
    targetKind: "article",
    articleId: id,
    now,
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
  const now = Date.now();
  await recordSignal(ctx, {
    userId,
    articleId: article._id,
    saved: true,
    opens: 0,
    dwellMs: 0,
    maxProgress: 0,
    now,
  });
  await touchUserActivity(ctx, userId, now);
  if (article.origin !== "brief") {
    await enqueueLearningCandidate(ctx, {
      userId,
      articleId: article._id,
      reason: "saved",
      now,
    });
  }
  await enqueueIndexingJob(ctx, {
    userId,
    targetKind: "article",
    articleId: article._id,
    now,
  });
  return article._id;
}

export const save = mutation({
  args: saveFields,
  returns: v.id("articles"),
  handler: async (ctx, args) =>
    saveArticleForUser(ctx, await requireUserId(ctx), args),
});

const originValidator = v.union(
  v.literal("saved"),
  v.literal("found"),
  v.literal("brief"),
  v.literal("bookmark"),
);

async function findMatchingFind(
  ctx: QueryCtx | MutationCtx,
  userId: string,
  articleUrl: string,
  articleId?: Id<"articles">,
): Promise<Doc<"finds"> | null> {
  if (articleId) {
    const byArticleId = await ctx.db
      .query("finds")
      .withIndex("by_user_and_articleId", (q) =>
        q.eq("userId", userId).eq("articleId", articleId),
      )
      .first();
    if (byArticleId) {
      return byArticleId;
    }
  }
  const exact = await ctx.db
    .query("finds")
    .withIndex("by_user_and_url", (q) =>
      q.eq("userId", userId).eq("url", articleUrl),
    )
    .unique();
  if (exact) {
    return exact;
  }
  const normalized = normalizeSourceUrl(articleUrl);
  if (normalized.ok && normalized.source.url !== articleUrl) {
    return await ctx.db
      .query("finds")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", userId).eq("url", normalized.source.url),
      )
      .unique();
  }
  return null;
}

export const setSaved = mutation({
  args: {
    id: v.id("articles"),
    saved: v.boolean(),
  },
  returns: v.object({
    saved: v.boolean(),
    origin: v.optional(originValidator),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const article = await ctx.db.get("articles", args.id);
    if (!article || article.userId !== userId) {
      throw new ConvexError("Article not found.");
    }
    if (
      article.origin === "brief" ||
      article.url.startsWith("urn:reader:brief:")
    ) {
      throw new ConvexError("Research briefs cannot be bookmarked.");
    }

    const matchingFind = await findMatchingFind(
      ctx,
      userId,
      article.url,
      article._id,
    );

    if (args.saved) {
      const alreadySaved =
        article.origin === undefined ||
        article.origin === "saved" ||
        article.origin === "bookmark";
      if (!alreadySaved) {
        await promoteArticleToSaved(ctx, userId, article._id);
      }
      if (matchingFind && matchingFind.status !== "saved") {
        await ctx.db.patch("finds", matchingFind._id, {
          status: "saved",
          articleId: article._id,
        });
      }
      const nextOrigin = alreadySaved ? article.origin : ("saved" as const);
      return {
        saved: true,
        ...(nextOrigin !== undefined ? { origin: nextOrigin } : {}),
      };
    }

    if (article.origin !== "found") {
      const now = Date.now();
      await ctx.db.patch("articles", article._id, { origin: "found" });
      await clearSavedSignal(ctx, userId, article._id, now);
      await touchUserActivity(ctx, userId, now);
      await enqueueIndexingJob(ctx, {
        userId,
        targetKind: "article",
        articleId: article._id,
        now,
      });
    }
    if (matchingFind && matchingFind.status === "saved") {
      await ctx.db.patch("finds", matchingFind._id, {
        status: "new",
        articleId: article._id,
      });
    }
    return { saved: false, origin: "found" as const };
  },
});

const briefSummaryValidator = articleSummary.extend({
  domain: v.optional(v.string()),
  slot: v.optional(
    v.union(
      v.literal("deepening"),
      v.literal("topic_radar"),
      v.literal("cross_pollination"),
      v.literal("adjacent"),
    ),
  ),
  format: v.optional(
    v.union(
      v.literal("deep_dive"),
      v.literal("debate_map"),
      v.literal("state_of_play"),
      v.literal("field_note"),
    ),
  ),
  feedback: v.optional(v.union(v.literal("helpful"), v.literal("dismissed"))),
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
    return brief ? await toSummary(ctx, brief) : null;
  },
});

export const recentBriefs = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(briefSummaryValidator),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const limit = Math.max(1, Math.min(args.limit ?? 3, 10));
    const rows = await ctx.db
      .query("articles")
      .withIndex("by_user_and_origin", (q) =>
        q.eq("userId", userId).eq("origin", "brief"),
      )
      .order("desc")
      .take(limit * 3);

    const visible = [];
    for (const row of rows) {
      const [run] = await ctx.db
        .query("researchRuns")
        .withIndex("by_user_and_articleId", (q) =>
          q.eq("userId", userId).eq("articleId", row._id),
        )
        .order("desc")
        .take(1);
      if (run?.feedback === "dismissed") {
        continue;
      }
      const summary = await toSummary(ctx, row);
      visible.push({
        ...summary,
        ...(run?.domain ? { domain: run.domain } : {}),
        ...(run?.slot ? { slot: run.slot } : {}),
        ...(run?.format ? { format: run.format } : {}),
        ...(run?.feedback ? { feedback: run.feedback } : {}),
      });
      if (visible.length >= limit) {
        break;
      }
    }
    return visible;
  },
});

export const listBriefs = query({
  args: {},
  returns: v.array(briefSummaryValidator),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("articles")
      .withIndex("by_user_and_origin", (q) =>
        q.eq("userId", userId).eq("origin", "brief"),
      )
      .order("desc")
      .take(20);
    const results = [];
    for (const row of rows) {
      const [run] = await ctx.db
        .query("researchRuns")
        .withIndex("by_user_and_articleId", (q) =>
          q.eq("userId", userId).eq("articleId", row._id),
        )
        .order("desc")
        .take(1);
      const summary = await toSummary(ctx, row);
      results.push({
        ...summary,
        ...(run?.domain ? { domain: run.domain } : {}),
        ...(run?.slot ? { slot: run.slot } : {}),
        ...(run?.format ? { format: run.format } : {}),
        ...(run?.feedback ? { feedback: run.feedback } : {}),
      });
    }
    return results;
  },
});

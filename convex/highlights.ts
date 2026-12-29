import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requireUserId } from "./lib/auth";
import {
  deleteSourceFromIndex,
  enqueueIndexingJob,
  sourceKeyFor,
} from "./searchIndex";
import { touchUserActivity } from "./settings";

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
  articleId: v.optional(v.id("articles")),
  magazinePieceId: v.optional(v.id("magazinePieces")),
  quote: v.string(),
  prefix: v.optional(v.string()),
  suffix: v.optional(v.string()),
  startOffset: v.number(),
  endOffset: v.number(),
  color: v.optional(highlightColorValidator),
  updatedAt: v.number(),
});

export const magazinePieceHighlights = v.object({
  pieceId: v.id("magazinePieces"),
  highlights: v.array(highlightDoc),
});

export const savedHighlightItem = v.object({
  _id: v.id("highlights"),
  _creationTime: v.number(),
  articleId: v.optional(v.id("articles")),
  magazinePieceId: v.optional(v.id("magazinePieces")),
  magazineIssueNumber: v.optional(v.number()),
  magazinePieceSlug: v.optional(v.string()),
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
const MAX_MAGAZINE_PIECES = 20;

type HighlightColor = "yellow" | "blue" | "green" | "pink";

function cleanOptionalContext(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.slice(0, MAX_CONTEXT_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
}

function sortHighlightDocs(rows: Doc<"highlights">[]): Doc<"highlights">[] {
  return rows.sort(
    (a, b) => a.startOffset - b.startOffset || a._creationTime - b._creationTime,
  );
}

function validateHighlightSpan(args: {
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
  color?: HighlightColor;
}) {
  const quote = args.quote;
  if (!quote.trim()) {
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

  return {
    quote,
    prefix: cleanOptionalContext(args.prefix),
    suffix: cleanOptionalContext(args.suffix),
    startOffset: args.startOffset,
    endOffset: args.endOffset,
    color: args.color ?? ("yellow" as const),
  };
}

async function upsertArticleHighlight(
  ctx: MutationCtx,
  userId: string,
  articleId: Id<"articles">,
  span: ReturnType<typeof validateHighlightSpan>,
  now: number,
): Promise<Doc<"highlights">> {
  const existingForArticle = await ctx.db
    .query("highlights")
    .withIndex("by_user_and_article", (q) =>
      q.eq("userId", userId).eq("articleId", articleId),
    )
    .take(MAX_LIST_LIMIT);
  const duplicate = existingForArticle.find(
    (item) =>
      item.startOffset === span.startOffset &&
      item.endOffset === span.endOffset &&
      item.quote === span.quote,
  );
  if (duplicate) {
    await ctx.db.patch("highlights", duplicate._id, {
      color: span.color,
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
    articleId,
    quote: span.quote,
    ...(span.prefix !== undefined ? { prefix: span.prefix } : {}),
    ...(span.suffix !== undefined ? { suffix: span.suffix } : {}),
    startOffset: span.startOffset,
    endOffset: span.endOffset,
    color: span.color,
    updatedAt: now,
  });

  const created = await ctx.db.get("highlights", id);
  if (!created) {
    throw new Error("Could not create highlight.");
  }
  await enqueueIndexingJob(ctx, {
    userId,
    targetKind: "highlight",
    highlightId: created._id,
    now,
  });
  return created;
}

async function upsertMagazinePieceHighlight(
  ctx: MutationCtx,
  userId: string,
  magazinePieceId: Id<"magazinePieces">,
  span: ReturnType<typeof validateHighlightSpan>,
  now: number,
): Promise<Doc<"highlights">> {
  const existingForPiece = await ctx.db
    .query("highlights")
    .withIndex("by_user_and_magazinePiece", (q) =>
      q.eq("userId", userId).eq("magazinePieceId", magazinePieceId),
    )
    .take(MAX_LIST_LIMIT);
  const duplicate = existingForPiece.find(
    (item) =>
      item.startOffset === span.startOffset &&
      item.endOffset === span.endOffset &&
      item.quote === span.quote,
  );
  if (duplicate) {
    await ctx.db.patch("highlights", duplicate._id, {
      color: span.color,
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
    magazinePieceId,
    quote: span.quote,
    ...(span.prefix !== undefined ? { prefix: span.prefix } : {}),
    ...(span.suffix !== undefined ? { suffix: span.suffix } : {}),
    startOffset: span.startOffset,
    endOffset: span.endOffset,
    color: span.color,
    updatedAt: now,
  });

  const created = await ctx.db.get("highlights", id);
  if (!created) {
    throw new Error("Could not create highlight.");
  }
  await enqueueIndexingJob(ctx, {
    userId,
    targetKind: "highlight",
    highlightId: created._id,
    now,
  });
  return created;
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
    return sortHighlightDocs(rows);
  },
});

export const listByMagazineIssue = query({
  args: { issueId: v.id("magazineIssues") },
  returns: v.array(magazinePieceHighlights),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const issue = await ctx.db.get("magazineIssues", args.issueId);
    if (!issue || issue.userId !== userId) {
      return [];
    }

    const pieces = await ctx.db
      .query("magazinePieces")
      .withIndex("by_issue_and_position", (q) => q.eq("issueId", issue._id))
      .order("asc")
      .take(MAX_MAGAZINE_PIECES);

    const highlightable = pieces.filter((piece) => piece.kind !== "marginalia");

    return await Promise.all(
      highlightable.map(async (piece) => {
        if (piece.articleId) {
          const article = await ctx.db.get("articles", piece.articleId);
          if (article && article.userId === userId) {
            const rows = await ctx.db
              .query("highlights")
              .withIndex("by_user_and_article", (q) =>
                q.eq("userId", userId).eq("articleId", article._id),
              )
              .order("asc")
              .take(MAX_LIST_LIMIT);
            return {
              pieceId: piece._id,
              highlights: sortHighlightDocs(rows),
            };
          }
        }
        const rows = await ctx.db
          .query("highlights")
          .withIndex("by_user_and_magazinePiece", (q) =>
            q.eq("userId", userId).eq("magazinePieceId", piece._id),
          )
          .order("asc")
          .take(MAX_LIST_LIMIT);
        return {
          pieceId: piece._id,
          highlights: sortHighlightDocs(rows),
        };
      }),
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
    const pieceIds = new Set<Id<"magazinePieces">>();
    for (const row of rows) {
      if (row.articleId) {
        articleIds.add(row.articleId);
      } else if (row.magazinePieceId) {
        pieceIds.add(row.magazinePieceId);
      }
    }

    const articleMap = new Map<Id<"articles">, Doc<"articles"> | null>();
    const pieceMap = new Map<
      Id<"magazinePieces">,
      { piece: Doc<"magazinePieces">; issue: Doc<"magazineIssues"> } | null
    >();

    await Promise.all([
      ...Array.from(articleIds).map(async (articleId) => {
        const article = await ctx.db.get("articles", articleId);
        articleMap.set(
          articleId,
          article && article.userId === userId ? article : null,
        );
      }),
      ...Array.from(pieceIds).map(async (pieceId) => {
        const piece = await ctx.db.get("magazinePieces", pieceId);
        if (!piece || piece.userId !== userId) {
          pieceMap.set(pieceId, null);
          return;
        }
        const issue = await ctx.db.get("magazineIssues", piece.issueId);
        if (!issue || issue.userId !== userId) {
          pieceMap.set(pieceId, null);
          return;
        }
        pieceMap.set(pieceId, { piece, issue });
      }),
    ]);

    const results = [];
    for (const row of rows) {
      if (row.articleId) {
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
          ...(article.source !== undefined
            ? { articleSource: article.source }
            : {}),
          ...(article.author !== undefined
            ? { articleAuthor: article.author }
            : {}),
          ...(article.imageUrl !== undefined
            ? { articleImageUrl: article.imageUrl }
            : {}),
        });
        continue;
      }

      if (row.magazinePieceId) {
        const hydrated = pieceMap.get(row.magazinePieceId);
        if (!hydrated) {
          continue;
        }
        const { piece, issue } = hydrated;
        const issueLabel = `Queue Issue ${String(issue.issueNumber).padStart(2, "0")}`;
        const sourceLabel = piece.sourceLabel ?? issueLabel;
        results.push({
          _id: row._id,
          _creationTime: row._creationTime,
          magazinePieceId: row.magazinePieceId,
          magazineIssueNumber: issue.issueNumber,
          magazinePieceSlug: piece.slug,
          quote: row.quote,
          ...(row.prefix !== undefined ? { prefix: row.prefix } : {}),
          ...(row.suffix !== undefined ? { suffix: row.suffix } : {}),
          startOffset: row.startOffset,
          endOffset: row.endOffset,
          ...(row.color !== undefined ? { color: row.color } : {}),
          updatedAt: row.updatedAt,
          articleTitle: piece.title,
          articleUrl: piece.sourceUrl ?? "",
          articleSource: sourceLabel,
          ...(piece.byline !== undefined ? { articleAuthor: piece.byline } : {}),
        });
      }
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

    const span = validateHighlightSpan(args);
    const now = Date.now();
    await touchUserActivity(ctx, userId, now);

    return await upsertArticleHighlight(ctx, userId, args.articleId, span, now);
  },
});

export const createForMagazinePiece = mutation({
  args: {
    pieceId: v.id("magazinePieces"),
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
    const piece = await ctx.db.get("magazinePieces", args.pieceId);
    if (!piece || piece.userId !== userId || piece.kind === "marginalia") {
      throw new Error("Magazine piece not found");
    }

    const span = validateHighlightSpan(args);
    const now = Date.now();
    await touchUserActivity(ctx, userId, now);

    if (piece.articleId) {
      const article = await ctx.db.get("articles", piece.articleId);
      if (article && article.userId === userId) {
        return await upsertArticleHighlight(ctx, userId, article._id, span, now);
      }
    }

    return await upsertMagazinePieceHighlight(ctx, userId, piece._id, span, now);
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
    await deleteSourceFromIndex(
      ctx,
      userId,
      sourceKeyFor("highlight", existing._id),
    );
    return null;
  },
});

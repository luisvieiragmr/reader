import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { requireUserId } from "./lib/auth";
import {
  formatIssueDateLabel,
  isoWeekKey,
} from "../shared/magazine-curation";
import {
  getMagazineArtStyle,
  selectIssueArtStyle,
} from "../shared/magazine-styles";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const CANDIDATE_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const FRIDAY_UTC_DAY = 5;
const FRIDAY_DELIVERY_UTC_HOUR = 6;
const FRIDAY_USER_BATCH = 24;
const ISSUES_LIST_LIMIT = 24;
const ARTICLES_SCAN_LIMIT = 60;
const FINDS_SCAN_LIMIT = 40;
const HIGHLIGHTS_SCAN_LIMIT = 24;
const PAST_PIECES_LIMIT = 80;

const issueStatusValidator = v.union(
  v.literal("planning"),
  v.literal("writing"),
  v.literal("illustrating"),
  v.literal("ready"),
  v.literal("failed"),
);

const pieceKindValidator = v.union(
  v.literal("commissioned"),
  v.literal("saved"),
  v.literal("bookmark"),
  v.literal("brief"),
  v.literal("find"),
  v.literal("marginalia"),
);

const highlightItemValidator = v.object({
  quote: v.string(),
  note: v.optional(v.string()),
  articleTitle: v.string(),
  source: v.optional(v.string()),
});

const issueSummaryValidator = v.object({
  _id: v.id("magazineIssues"),
  issueNumber: v.number(),
  weekKey: v.string(),
  title: v.string(),
  dateLabel: v.string(),
  publishedAt: v.number(),
  status: issueStatusValidator,
  artStyleSlug: v.string(),
  artStyleName: v.string(),
  coverInk: v.union(v.literal("light"), v.literal("dark")),
  accentColor: v.string(),
  coverUrl: v.union(v.string(), v.null()),
  coverAlt: v.optional(v.string()),
  error: v.optional(v.string()),
  artError: v.optional(v.string()),
});

const pieceSummaryValidator = v.object({
  _id: v.id("magazinePieces"),
  position: v.number(),
  slug: v.string(),
  kind: pieceKindValidator,
  articleId: v.optional(v.id("articles")),
  title: v.string(),
  byline: v.optional(v.string()),
  sourceLabel: v.optional(v.string()),
  sourceUrl: v.optional(v.string()),
  bodyHtml: v.string(),
  wordCount: v.number(),
  artUrl: v.union(v.string(), v.null()),
  artAlt: v.optional(v.string()),
  highlights: v.optional(v.array(highlightItemValidator)),
});

const fullIssueValidator = v.object({
  issue: issueSummaryValidator,
  pieces: v.array(pieceSummaryValidator),
});

async function resolveIssueSummary(
  ctx: QueryCtx,
  issue: Doc<"magazineIssues">,
) {
  const coverUrl = issue.coverStorageId
    ? await ctx.storage.getUrl(issue.coverStorageId)
    : null;
  return {
    _id: issue._id,
    issueNumber: issue.issueNumber,
    weekKey: issue.weekKey,
    title: issue.title,
    dateLabel: issue.dateLabel,
    publishedAt: issue.publishedAt,
    status: issue.status,
    artStyleSlug: issue.artStyleSlug,
    artStyleName: issue.artStyleName,
    coverInk: issue.coverInk,
    accentColor: issue.accentColor,
    coverUrl,
    coverAlt: issue.coverAlt,
    error: issue.error,
    artError: issue.artError,
  };
}

async function resolvePieceSummary(
  ctx: QueryCtx,
  piece: Doc<"magazinePieces">,
) {
  const artUrl = piece.artStorageId
    ? await ctx.storage.getUrl(piece.artStorageId)
    : null;
  return {
    _id: piece._id,
    position: piece.position,
    slug: piece.slug,
    kind: piece.kind,
    articleId: piece.articleId,
    title: piece.title,
    byline: piece.byline,
    sourceLabel: piece.sourceLabel,
    sourceUrl: piece.sourceUrl,
    bodyHtml: piece.bodyHtml,
    wordCount: piece.wordCount,
    artUrl,
    artAlt: piece.artAlt,
    highlights: piece.highlights,
  };
}

async function createScheduledIssue(
  ctx: MutationCtx,
  {
    userId,
    now,
    weekKey,
    requestedStyleSlug,
  }: {
    userId: string;
    now: number;
    weekKey: string;
    requestedStyleSlug?: string;
  },
): Promise<{ issueId: Id<"magazineIssues">; issueNumber: number }> {
  const recentIssues = await ctx.db
    .query("magazineIssues")
    .withIndex("by_user_and_issueNumber", (q) => q.eq("userId", userId))
    .order("desc")
    .take(8);

  const inProgress = recentIssues.find(
    (issue) =>
      issue.status === "planning" ||
      issue.status === "writing" ||
      issue.status === "illustrating",
  );
  if (inProgress) {
    return { issueId: inProgress._id, issueNumber: inProgress.issueNumber };
  }

  const nextIssueNumber =
    recentIssues.length > 0 ? recentIssues[0].issueNumber + 1 : 1;
  const style = selectIssueArtStyle({
    issueNumber: nextIssueNumber,
    recentStyleSlugs: recentIssues.map((issue) => issue.artStyleSlug),
    requestedStyleSlug,
  });

  const issueId = await ctx.db.insert("magazineIssues", {
    userId,
    issueNumber: nextIssueNumber,
    weekKey,
    title: "Assembling Edition",
    dateLabel: formatIssueDateLabel(now),
    publishedAt: now,
    weekStart: now - WEEK_MS,
    weekEnd: now,
    status: "planning",
    artStyleSlug: style.slug,
    artStyleName: style.name,
    artStylePrompt: style.styleBible,
    coverInk: style.coverInk,
    accentColor: style.accentColor,
  });

  await ctx.scheduler.runAfter(0, internal.magazineAction.generateIssue, {
    issueId,
  });

  return { issueId, issueNumber: nextIssueNumber };
}

export const listIssues = query({
  args: {},
  returns: v.array(issueSummaryValidator),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("magazineIssues")
      .withIndex("by_user_and_issueNumber", (q) => q.eq("userId", userId))
      .order("desc")
      .take(ISSUES_LIST_LIMIT);
    return await Promise.all(rows.map((row) => resolveIssueSummary(ctx, row)));
  },
});

export const getIssue = query({
  args: {
    issueNumber: v.optional(v.number()),
  },
  returns: v.union(fullIssueValidator, v.null()),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    let issue: Doc<"magazineIssues"> | null = null;

    if (typeof args.issueNumber === "number") {
      issue = await ctx.db
        .query("magazineIssues")
        .withIndex("by_user_and_issueNumber", (q) =>
          q.eq("userId", userId).eq("issueNumber", args.issueNumber!),
        )
        .unique();
    } else {
      const latest = await ctx.db
        .query("magazineIssues")
        .withIndex("by_user_and_issueNumber", (q) => q.eq("userId", userId))
        .order("desc")
        .take(1);
      issue = latest[0] ?? null;
    }

    if (!issue) {
      return null;
    }

    const pieces = await ctx.db
      .query("magazinePieces")
      .withIndex("by_issue_and_position", (q) => q.eq("issueId", issue._id))
      .order("asc")
      .take(20);

    return {
      issue: await resolveIssueSummary(ctx, issue),
      pieces: await Promise.all(
        pieces.map((piece) => resolvePieceSummary(ctx, piece)),
      ),
    };
  },
});

export const requestIssueGeneration = mutation({
  args: {
    styleSlug: v.optional(v.string()),
  },
  returns: v.object({
    issueId: v.id("magazineIssues"),
    issueNumber: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const now = Date.now();
    return await createScheduledIssue(ctx, {
      userId,
      now,
      weekKey: `${isoWeekKey(now)}-manual-${now}`,
      requestedStyleSlug: args.styleSlug,
    });
  },
});

export const regenerateIssueArtwork = mutation({
  args: {
    issueId: v.id("magazineIssues"),
    styleSlug: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const issue = await ctx.db.get("magazineIssues", args.issueId);
    if (!issue || issue.userId !== userId) {
      throw new ConvexError("Issue not found.");
    }
    const style = args.styleSlug
      ? getMagazineArtStyle(args.styleSlug)
      : getMagazineArtStyle(issue.artStyleSlug);

    await ctx.db.patch("magazineIssues", issue._id, {
      status: "illustrating",
      artStyleSlug: style.slug,
      artStyleName: style.name,
      artStylePrompt: style.styleBible,
      coverInk: style.coverInk,
      accentColor: style.accentColor,
      artError: undefined,
      error: undefined,
    });

    await ctx.scheduler.runAfter(0, internal.magazineAction.illustrateIssue, {
      issueId: issue._id,
    });
    return null;
  },
});

/** Runs hourly via cron; triggers one weekly issue per active user every Friday morning. */
export const claimFridayDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const utcNow = new Date(now);
    if (
      utcNow.getUTCDay() !== FRIDAY_UTC_DAY ||
      utcNow.getUTCHours() < FRIDAY_DELIVERY_UTC_HOUR
    ) {
      return null;
    }

    const weekKey = isoWeekKey(now);
    const activePrefs = await ctx.db
      .query("preferences")
      .take(FRIDAY_USER_BATCH);

    for (const pref of activePrefs) {
      const existing = await ctx.db
        .query("magazineIssues")
        .withIndex("by_user_and_weekKey", (q) =>
          q.eq("userId", pref.userId).eq("weekKey", weekKey),
        )
        .take(1);
      if (existing.length > 0) {
        continue;
      }
      await createScheduledIssue(ctx, {
        userId: pref.userId,
        now,
        weekKey,
      });
    }
    return null;
  },
});

/** Dashboard / CLI helper to trigger an issue for a specific userId directly. */
export const triggerForUser = internalMutation({
  args: {
    userId: v.string(),
    styleSlug: v.optional(v.string()),
  },
  returns: v.object({
    issueId: v.id("magazineIssues"),
    issueNumber: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();
    return await createScheduledIssue(ctx, {
      userId: args.userId,
      now,
      weekKey: `${isoWeekKey(now)}-manual-${now}`,
      requestedStyleSlug: args.styleSlug,
    });
  },
});

export const prepareGenerationContext = internalQuery({
  args: {
    issueId: v.id("magazineIssues"),
  },
  returns: v.union(
    v.null(),
    v.object({
      issueId: v.id("magazineIssues"),
      userId: v.string(),
      issueNumber: v.number(),
      artStyleSlug: v.string(),
      recentIssueTitles: v.array(v.string()),
      topics: v.array(v.string()),
      learnedTopics: v.array(v.string()),
      articles: v.array(
        v.object({
          _id: v.id("articles"),
          url: v.string(),
          title: v.string(),
          author: v.optional(v.string()),
          source: v.optional(v.string()),
          excerpt: v.optional(v.string()),
          bodyHtml: v.string(),
          wordCount: v.number(),
          origin: v.optional(
            v.union(
              v.literal("saved"),
              v.literal("found"),
              v.literal("brief"),
              v.literal("bookmark"),
            ),
          ),
          createdAt: v.number(),
          readProgress: v.optional(v.number()),
        }),
      ),
      finds: v.array(
        v.object({
          _id: v.id("finds"),
          url: v.string(),
          title: v.string(),
          host: v.string(),
          excerpt: v.optional(v.string()),
          articleId: v.optional(v.id("articles")),
          score: v.optional(v.number()),
          createdAt: v.number(),
        }),
      ),
      highlights: v.array(
        v.object({
          quote: v.string(),
          articleTitle: v.string(),
          source: v.optional(v.string()),
          createdAt: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const issue = await ctx.db.get("magazineIssues", args.issueId);
    if (!issue) {
      return null;
    }
    const userId = issue.userId;
    const cutoff = issue.weekEnd - CANDIDATE_LOOKBACK_MS;

    const [
      recentIssues,
      pastPieces,
      prefs,
      learned,
      rawArticles,
      rawFinds,
      rawHighlights,
    ] = await Promise.all([
      ctx.db
        .query("magazineIssues")
        .withIndex("by_user_and_issueNumber", (q) => q.eq("userId", userId))
        .order("desc")
        .take(10),
      ctx.db
        .query("magazinePieces")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(PAST_PIECES_LIMIT),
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
        .query("articles")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(ARTICLES_SCAN_LIMIT),
      ctx.db
        .query("finds")
        .withIndex("by_user_and_status", (q) =>
          q.eq("userId", userId).eq("status", "new"),
        )
        .order("desc")
        .take(FINDS_SCAN_LIMIT),
      ctx.db
        .query("highlights")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .order("desc")
        .take(HIGHLIGHTS_SCAN_LIMIT),
    ]);

    const usedArticleIds = new Set<string>();
    const usedUrls = new Set<string>();
    for (const piece of pastPieces) {
      if (piece.issueId === issue._id) {
        continue;
      }
      if (piece.articleId) {
        usedArticleIds.add(piece.articleId);
      }
      if (piece.sourceUrl) {
        usedUrls.add(piece.sourceUrl);
      }
    }

    const articlePool = rawArticles.filter(
      (a) => !usedArticleIds.has(a._id) && !usedUrls.has(a.url),
    );
    const recentFirst = articlePool.filter((a) => a._creationTime >= cutoff);
    const selectedArticles = (
      recentFirst.length >= 6 ? recentFirst : articlePool
    ).slice(0, 24);

    const engagements = await Promise.all(
      selectedArticles.map((article) =>
        ctx.db
          .query("engagement")
          .withIndex("by_user_and_article", (q) =>
            q.eq("userId", userId).eq("articleId", article._id),
          )
          .unique(),
      ),
    );

    const articles = selectedArticles.map((article, idx) => ({
      _id: article._id,
      url: article.url,
      title: article.title,
      author: article.author,
      source: article.source,
      excerpt: article.excerpt,
      bodyHtml: article.bodyHtml,
      wordCount: article.wordCount,
      origin: article.origin,
      createdAt: article._creationTime,
      readProgress: engagements[idx]?.maxProgress,
    }));

    const finds = rawFinds
      .filter((f) => !usedUrls.has(f.url))
      .slice(0, 16)
      .map((find) => ({
        _id: find._id,
        url: find.url,
        title: find.title,
        host: find.host,
        excerpt: find.excerpt,
        articleId: find.articleId,
        score: find.score,
        createdAt: find._creationTime,
      }));

    const highlightArticles = await Promise.all(
      rawHighlights.slice(0, 10).map((h) => ctx.db.get("articles", h.articleId)),
    );
    const highlights = rawHighlights
      .slice(0, 10)
      .map((h, idx) => ({
        quote: h.quote,
        articleTitle: highlightArticles[idx]?.title ?? "Saved reading",
        source: highlightArticles[idx]?.source,
        createdAt: h._creationTime,
      }));

    return {
      issueId: issue._id,
      userId,
      issueNumber: issue.issueNumber,
      artStyleSlug: issue.artStyleSlug,
      recentIssueTitles: recentIssues
        .filter((item) => item._id !== issue._id)
        .map((item) => item.title),
      topics: prefs?.topics ?? [],
      learnedTopics: learned.map((item) => item.label),
      articles,
      finds,
      highlights,
    };
  },
});

export const getIssueForIllustration = internalQuery({
  args: {
    issueId: v.id("magazineIssues"),
  },
  returns: v.union(
    v.null(),
    v.object({
      issueId: v.id("magazineIssues"),
      title: v.string(),
      artStyleSlug: v.string(),
      coverPrompt: v.optional(v.string()),
      coverStorageId: v.optional(v.id("_storage")),
      pieces: v.array(
        v.object({
          _id: v.id("magazinePieces"),
          title: v.string(),
          kind: pieceKindValidator,
          artPrompt: v.optional(v.string()),
          artStorageId: v.optional(v.id("_storage")),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const issue = await ctx.db.get("magazineIssues", args.issueId);
    if (!issue) {
      return null;
    }
    const pieces = await ctx.db
      .query("magazinePieces")
      .withIndex("by_issue_and_position", (q) => q.eq("issueId", issue._id))
      .order("asc")
      .take(20);
    return {
      issueId: issue._id,
      title: issue.title,
      artStyleSlug: issue.artStyleSlug,
      coverPrompt: issue.coverPrompt,
      coverStorageId: issue.coverStorageId,
      pieces: pieces.map((piece) => ({
        _id: piece._id,
        title: piece.title,
        kind: piece.kind,
        artPrompt: piece.artPrompt,
        artStorageId: piece.artStorageId,
      })),
    };
  },
});

export const setIssueStatus = internalMutation({
  args: {
    issueId: v.id("magazineIssues"),
    status: issueStatusValidator,
    title: v.optional(v.string()),
    coverPrompt: v.optional(v.string()),
    coverAlt: v.optional(v.string()),
    error: v.optional(v.string()),
    artError: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const patch: Partial<Doc<"magazineIssues">> = {
      status: args.status,
    };
    if (args.title !== undefined) patch.title = args.title;
    if (args.coverPrompt !== undefined) patch.coverPrompt = args.coverPrompt;
    if (args.coverAlt !== undefined) patch.coverAlt = args.coverAlt;
    if (args.error !== undefined) patch.error = args.error;
    if (args.artError !== undefined) patch.artError = args.artError;
    await ctx.db.patch("magazineIssues", args.issueId, patch);
    return null;
  },
});

export const savePieces = internalMutation({
  args: {
    issueId: v.id("magazineIssues"),
    userId: v.string(),
    pieces: v.array(
      v.object({
        position: v.number(),
        slug: v.string(),
        kind: pieceKindValidator,
        articleId: v.optional(v.id("articles")),
        title: v.string(),
        byline: v.optional(v.string()),
        sourceLabel: v.optional(v.string()),
        sourceUrl: v.optional(v.string()),
        bodyHtml: v.string(),
        wordCount: v.number(),
        artPrompt: v.optional(v.string()),
        artAlt: v.optional(v.string()),
        highlights: v.optional(v.array(highlightItemValidator)),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("magazinePieces")
      .withIndex("by_issue_and_position", (q) => q.eq("issueId", args.issueId))
      .take(40);
    for (const row of existing) {
      await ctx.db.delete("magazinePieces", row._id);
    }
    for (const piece of args.pieces) {
      await ctx.db.insert("magazinePieces", {
        issueId: args.issueId,
        userId: args.userId,
        ...piece,
      });
    }
    return null;
  },
});

export const saveCoverStorage = internalMutation({
  args: {
    issueId: v.id("magazineIssues"),
    storageId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch("magazineIssues", args.issueId, {
      coverStorageId: args.storageId,
    });
    return null;
  },
});

export const savePieceArtStorage = internalMutation({
  args: {
    pieceId: v.id("magazinePieces"),
    storageId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch("magazinePieces", args.pieceId, {
      artStorageId: args.storageId,
    });
    return null;
  },
});

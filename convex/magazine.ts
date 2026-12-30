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
import { readArticleBody } from "./lib/articleBodies";
import {
  isDevControlsAllowed,
  isWeeklyMagazineCronEnabled,
  WEEKLY_MAGAZINE_CRON_SETTING_KEY,
  writeDeploymentSetting,
} from "./lib/devControls";
import {
  deleteSourceFromIndex,
  enqueueIndexingJob,
  sourceKeyFor,
} from "./searchIndex";
import {
  editorialGraphicValidator,
  magazineLetterValidator,
  magazinePrintRoleValidator,
  magazinePrintStatusValidator,
} from "./lib/validators";
import {
  balanceCandidatesByOrigin,
  DEFAULT_ARTICLE_ORIGIN_QUOTAS,
  formatIssueDateLabel,
  isoWeekKey,
  type MagazineCandidateKind,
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
const SAVED_SCAN_LIMIT = 24;
const LEGACY_SAVED_SCAN_LIMIT = 16;
const BOOKMARK_SCAN_LIMIT = 24;
const FOUND_SCAN_LIMIT = 24;
const BRIEF_SCAN_LIMIT = 12;
const SELECTED_ARTICLES_LIMIT = 24;
const FINDS_SCAN_LIMIT = 40;
const HIGHLIGHTS_SCAN_LIMIT = 24;
const PAST_PIECES_LIMIT = 80;
const RECENT_PIECE_TITLES_LIMIT = 24;

function articleOriginKind(
  origin: Doc<"articles">["origin"],
): MagazineCandidateKind {
  if (origin === "bookmark") return "bookmark";
  if (origin === "brief") return "brief";
  if (origin === "found") return "find";
  return "saved";
}

async function safeDeleteStorage(
  ctx: MutationCtx,
  storageId: Id<"_storage"> | undefined,
): Promise<void> {
  if (!storageId) {
    return;
  }
  try {
    await ctx.storage.delete(storageId);
  } catch {
    // Blob may already have been deleted or garbage-collected.
  }
}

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
  printLetter: v.optional(magazineLetterValidator),
  openQuestions: v.optional(v.array(v.string())),
  printStatus: v.optional(magazinePrintStatusValidator),
  printPreparedAt: v.optional(v.number()),
  printError: v.optional(v.string()),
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
  printRole: v.optional(magazinePrintRoleValidator),
  printDeck: v.optional(v.string()),
  pullQuote: v.optional(v.string()),
  graphic: v.optional(editorialGraphicValidator),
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
    printLetter: issue.printLetter,
    openQuestions: issue.openQuestions,
    printStatus: issue.printStatus,
    printPreparedAt: issue.printPreparedAt,
    printError: issue.printError,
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
    printRole: piece.printRole,
    printDeck: piece.printDeck,
    pullQuote: piece.pullQuote,
    graphic: piece.graphic,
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

/** Manually trigger Print Edition curation, vector editorial graphics, and missing feature plates. */
export const preparePrintEdition = mutation({
  args: {
    issueId: v.id("magazineIssues"),
    forceRegenerateGraphics: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const issue = await ctx.db.get("magazineIssues", args.issueId);
    if (!issue || issue.userId !== userId) {
      throw new ConvexError("Issue not found.");
    }
    if (issue.printStatus === "preparing") {
      return null;
    }

    await ctx.db.patch("magazineIssues", issue._id, {
      printStatus: "preparing",
      printError: undefined,
    });

    await ctx.scheduler.runAfter(0, internal.magazineAction.preparePrintEdition, {
      issueId: issue._id,
      ...(args.forceRegenerateGraphics ? { forceRegenerateGraphics: true } : {}),
    });
    return null;
  },
});

/** Allow the user to curate an individual piece's print role from the Print Studio. */
export const updatePiecePrintRole = mutation({
  args: {
    pieceId: v.id("magazinePieces"),
    printRole: magazinePrintRoleValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const piece = await ctx.db.get("magazinePieces", args.pieceId);
    if (!piece || piece.userId !== userId) {
      throw new ConvexError("Piece not found.");
    }
    if (piece.kind === "marginalia" && args.printRole !== "marginalia") {
      throw new ConvexError("Marginalia always stays in the Marginalia slot.");
    }
    await ctx.db.patch("magazinePieces", piece._id, {
      printRole: args.printRole,
    });
    return null;
  },
});

/** Read deployment-wide weekly magazine cron toggle (dev deployments only). */
export const getDevCronControl = query({
  args: {},
  returns: v.object({
    available: v.boolean(),
    enabled: v.boolean(),
  }),
  handler: async (ctx) => {
    await requireUserId(ctx);
    if (!isDevControlsAllowed()) {
      return { available: false, enabled: true };
    }
    return {
      available: true,
      enabled: await isWeeklyMagazineCronEnabled(ctx),
    };
  },
});

/** Toggle automatic Friday magazine generation for the whole dev deployment. */
export const setDevCronEnabled = mutation({
  args: {
    enabled: v.boolean(),
  },
  returns: v.object({
    enabled: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await requireUserId(ctx);
    if (!isDevControlsAllowed()) {
      throw new ConvexError("Dev controls are disabled on this deployment.");
    }
    await writeDeploymentSetting(
      ctx,
      WEEKLY_MAGAZINE_CRON_SETTING_KEY,
      args.enabled,
    );
    return { enabled: args.enabled };
  },
});

/** Runs hourly via cron; triggers one weekly issue per active user every Friday morning. */
export const claimFridayDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (isDevControlsAllowed() && !(await isWeeklyMagazineCronEnabled(ctx))) {
      return null;
    }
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
      recentPieceTitles: v.array(v.string()),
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
      savedArticles,
      legacySavedArticles,
      bookmarkArticles,
      foundArticles,
      briefArticles,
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
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "saved"),
        )
        .order("desc")
        .take(SAVED_SCAN_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", undefined),
        )
        .order("desc")
        .take(LEGACY_SAVED_SCAN_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "bookmark"),
        )
        .order("desc")
        .take(BOOKMARK_SCAN_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "found"),
        )
        .order("desc")
        .take(FOUND_SCAN_LIMIT),
      ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", userId).eq("origin", "brief"),
        )
        .order("desc")
        .take(BRIEF_SCAN_LIMIT),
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
    const pastCommissionedTitles: string[] = [];
    const pastOtherTitles: string[] = [];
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
      if (piece.kind !== "marginalia" && piece.title.trim()) {
        if (piece.kind === "commissioned") {
          pastCommissionedTitles.push(piece.title.trim());
        } else {
          pastOtherTitles.push(piece.title.trim());
        }
      }
    }

    const recentPieceTitles = Array.from(
      new Set([...pastCommissionedTitles, ...pastOtherTitles]),
    ).slice(0, RECENT_PIECE_TITLES_LIMIT);

    const sortRecentFirst = (rows: Doc<"articles">[]) => {
      const eligible = rows
        .filter((a) => !usedArticleIds.has(a._id) && !usedUrls.has(a.url))
        .sort((a, b) => b._creationTime - a._creationTime);
      const recent = eligible.filter((a) => a._creationTime >= cutoff);
      const older = eligible.filter((a) => a._creationTime < cutoff);
      return [...recent, ...older];
    };

    const mergedSaved = sortRecentFirst([
      ...savedArticles,
      ...legacySavedArticles,
    ]);
    const combinedByOrigin = [
      ...mergedSaved,
      ...sortRecentFirst(bookmarkArticles),
      ...sortRecentFirst(foundArticles),
      ...sortRecentFirst(briefArticles),
    ];

    const seenArticleIds = new Set<string>();
    const dedupedArticles = combinedByOrigin.filter((article) => {
      if (seenArticleIds.has(article._id)) {
        return false;
      }
      seenArticleIds.add(article._id);
      return true;
    });

    const selectedArticles = balanceCandidatesByOrigin(
      dedupedArticles,
      (article) => articleOriginKind(article.origin),
      SELECTED_ARTICLES_LIMIT,
      DEFAULT_ARTICLE_ORIGIN_QUOTAS,
    );

    const [engagements, articleBodies] = await Promise.all([
      Promise.all(
        selectedArticles.map((article) =>
          ctx.db
            .query("engagement")
            .withIndex("by_user_and_article", (q) =>
              q.eq("userId", userId).eq("articleId", article._id),
            )
            .unique(),
        ),
      ),
      Promise.all(
        selectedArticles.map((article) => readArticleBody(ctx, article)),
      ),
    ]);

    const articles = selectedArticles.map((article, idx) => ({
      _id: article._id,
      url: article.url,
      title: article.title,
      author: article.author,
      source: article.source,
      excerpt: article.excerpt,
      bodyHtml: articleBodies[idx] ?? "",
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

    const highlightMeta = await Promise.all(
      rawHighlights.slice(0, 10).map(async (h) => {
        if (h.articleId) {
          const article = await ctx.db.get("articles", h.articleId);
          return {
            articleTitle: article?.title ?? "Saved reading",
            source: article?.source,
          };
        }
        if (h.magazinePieceId) {
          const piece = await ctx.db.get("magazinePieces", h.magazinePieceId);
          return {
            articleTitle: piece?.title ?? "Queue Magazine",
            source: piece?.sourceLabel ?? "Queue Magazine",
          };
        }
        return {
          articleTitle: "Saved reading",
          source: undefined,
        };
      }),
    );
    const highlights = rawHighlights
      .slice(0, 10)
      .map((h, idx) => ({
        quote: h.quote,
        articleTitle: highlightMeta[idx]?.articleTitle ?? "Saved reading",
        source: highlightMeta[idx]?.source,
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
      recentPieceTitles,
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
          printRole: v.optional(magazinePrintRoleValidator),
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
        printRole: piece.printRole,
        artPrompt: piece.artPrompt,
        artStorageId: piece.artStorageId,
      })),
    };
  },
});

export const getIssueForPrintPrep = internalQuery({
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
      openQuestions: v.optional(v.array(v.string())),
      pieces: v.array(
        v.object({
          _id: v.id("magazinePieces"),
          slug: v.string(),
          kind: pieceKindValidator,
          title: v.string(),
          sourceLabel: v.optional(v.string()),
          bodyHtml: v.string(),
          wordCount: v.number(),
          artPrompt: v.optional(v.string()),
          artStorageId: v.optional(v.id("_storage")),
          printRole: v.optional(magazinePrintRoleValidator),
          printDeck: v.optional(v.string()),
          pullQuote: v.optional(v.string()),
          graphic: v.optional(editorialGraphicValidator),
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
      openQuestions: issue.openQuestions,
      pieces: pieces.map((piece) => ({
        _id: piece._id,
        slug: piece.slug,
        kind: piece.kind,
        title: piece.title,
        sourceLabel: piece.sourceLabel,
        bodyHtml: piece.bodyHtml,
        wordCount: piece.wordCount,
        artPrompt: piece.artPrompt,
        artStorageId: piece.artStorageId,
        printRole: piece.printRole,
        printDeck: piece.printDeck,
        pullQuote: piece.pullQuote,
        graphic: piece.graphic,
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
    printLetter: v.optional(magazineLetterValidator),
    openQuestions: v.optional(v.array(v.string())),
    printStatus: v.optional(magazinePrintStatusValidator),
    printPreparedAt: v.optional(v.number()),
    printError: v.optional(v.string()),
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
    if (args.printLetter !== undefined) patch.printLetter = args.printLetter;
    if (args.openQuestions !== undefined) patch.openQuestions = args.openQuestions;
    if (args.printStatus !== undefined) patch.printStatus = args.printStatus;
    if (args.printPreparedAt !== undefined) patch.printPreparedAt = args.printPreparedAt;
    if (args.printError !== undefined) patch.printError = args.printError;
    if (args.error !== undefined) patch.error = args.error;
    if (args.artError !== undefined) patch.artError = args.artError;
    await ctx.db.patch("magazineIssues", args.issueId, patch);
    return null;
  },
});

export const savePrintEnrichment = internalMutation({
  args: {
    issueId: v.id("magazineIssues"),
    openQuestions: v.optional(v.array(v.string())),
    printStatus: magazinePrintStatusValidator,
    printPreparedAt: v.optional(v.number()),
    printError: v.optional(v.string()),
    pieces: v.array(
      v.object({
        pieceId: v.id("magazinePieces"),
        printRole: v.optional(magazinePrintRoleValidator),
        printDeck: v.optional(v.string()),
        pullQuote: v.optional(v.string()),
        graphic: v.optional(editorialGraphicValidator),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const item of args.pieces) {
      const patch: Partial<Doc<"magazinePieces">> = {};
      if (item.printRole !== undefined) patch.printRole = item.printRole;
      if (item.printDeck !== undefined) patch.printDeck = item.printDeck;
      if (item.pullQuote !== undefined) patch.pullQuote = item.pullQuote;
      if (item.graphic !== undefined) patch.graphic = item.graphic;
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch("magazinePieces", item.pieceId, patch);
      }
    }

    const issuePatch: Partial<Doc<"magazineIssues">> = {
      printStatus: args.printStatus,
      printError: args.printError,
    };
    if (args.openQuestions !== undefined) {
      issuePatch.openQuestions = args.openQuestions;
    }
    if (args.printPreparedAt !== undefined) {
      issuePatch.printPreparedAt = args.printPreparedAt;
    }
    await ctx.db.patch("magazineIssues", args.issueId, issuePatch);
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
        printRole: v.optional(magazinePrintRoleValidator),
        printDeck: v.optional(v.string()),
        pullQuote: v.optional(v.string()),
        graphic: v.optional(editorialGraphicValidator),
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
      await safeDeleteStorage(ctx, row.artStorageId);
      await ctx.db.delete("magazinePieces", row._id);
      await deleteSourceFromIndex(
        ctx,
        args.userId,
        sourceKeyFor("magazinePiece", row._id),
      );
    }
    const now = Date.now();
    for (const piece of args.pieces) {
      const pieceId = await ctx.db.insert("magazinePieces", {
        issueId: args.issueId,
        userId: args.userId,
        ...piece,
      });
      if (piece.kind !== "marginalia" && piece.articleId === undefined) {
        await enqueueIndexingJob(ctx, {
          userId: args.userId,
          targetKind: "magazinePiece",
          magazinePieceId: pieceId,
          now,
        });
      }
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
    const issue = await ctx.db.get("magazineIssues", args.issueId);
    const previousStorageId = issue?.coverStorageId;
    await ctx.db.patch("magazineIssues", args.issueId, {
      coverStorageId: args.storageId,
    });
    if (previousStorageId && previousStorageId !== args.storageId) {
      await safeDeleteStorage(ctx, previousStorageId);
    }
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
    const piece = await ctx.db.get("magazinePieces", args.pieceId);
    const previousStorageId = piece?.artStorageId;
    await ctx.db.patch("magazinePieces", args.pieceId, {
      artStorageId: args.storageId,
    });
    if (previousStorageId && previousStorageId !== args.storageId) {
      await safeDeleteStorage(ctx, previousStorageId);
    }
    return null;
  },
});

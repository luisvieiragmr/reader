import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import {
  deleteArticleWithBody,
  writeArticleBody,
} from "./lib/articleBodies";
import { requireUserId } from "./lib/auth";
import {
  DEV_BACKGROUND_CRONS_SETTING_KEY,
  isDevBackgroundCronsEnabled,
  isDevControlsAllowed,
  writeDeploymentSetting,
} from "./lib/devControls";
import { deleteSourceFromIndex, sourceKeyFor } from "./searchIndex";
import { normalizeSourceUrl } from "../shared/settings";

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_FOUND_AGE_MS = 14 * DAY_MS;
const MIGRATE_ARTICLES_BATCH = 40;
const MIGRATE_ENGAGEMENT_BATCH = 100;
const PRUNE_FOUND_BATCH = 40;
const PRUNE_MAX_BATCHES_PER_RUN = 5;

/** Read deployment-wide background crons toggle (dev deployments only). */
export const getDevBackgroundCronControl = query({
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
      enabled: await isDevBackgroundCronsEnabled(ctx),
    };
  },
});

/** Toggle automatic background crons (discovery, briefs, learning, X sync, indexing, pruning) on dev. */
export const setDevBackgroundCronEnabled = mutation({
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
    const enabled = await writeDeploymentSetting(
      ctx,
      DEV_BACKGROUND_CRONS_SETTING_KEY,
      args.enabled,
    );
    return { enabled };
  },
});

/**
 * Paginated backfill:
 * 1. Moves legacy inline `articles.bodyHtml` into `articleBodies` and unsets `articles.bodyHtml`.
 * 2. Normalizes legacy `origin: undefined` articles to `origin: "saved"`.
 */
export const migrateArticleBodiesBatch = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    numItems: v.optional(v.number()),
    autoContinue: v.optional(v.boolean()),
    chainEngagement: v.optional(v.boolean()),
  },
  returns: v.object({
    scanned: v.number(),
    migratedBodies: v.number(),
    migratedOrigins: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.max(
      1,
      Math.min(args.numItems ?? MIGRATE_ARTICLES_BATCH, 80),
    );
    const page = await ctx.db
      .query("articles")
      .paginate({ cursor: args.cursor ?? null, numItems });

    let migratedBodies = 0;
    let migratedOrigins = 0;

    for (const article of page.page) {
      const patch: { bodyHtml?: undefined; origin?: "saved" } = {};
      let needsPatch = false;

      if (article.bodyHtml !== undefined) {
        await writeArticleBody(ctx, article._id, article.bodyHtml);
        patch.bodyHtml = undefined;
        needsPatch = true;
        migratedBodies += 1;
      }

      if (article.origin === undefined) {
        patch.origin = "saved";
        needsPatch = true;
        migratedOrigins += 1;
      }

      if (needsPatch) {
        await ctx.db.patch("articles", article._id, patch);
      }
    }

    if (args.autoContinue) {
      if (!page.isDone) {
        await ctx.scheduler.runAfter(
          0,
          internal.maintenance.migrateArticleBodiesBatch,
          {
            cursor: page.continueCursor,
            numItems,
            autoContinue: true,
            chainEngagement: args.chainEngagement,
          },
        );
      } else if (args.chainEngagement) {
        await ctx.scheduler.runAfter(
          0,
          internal.maintenance.migrateEngagementHostsBatch,
          {
            cursor: null,
            autoContinue: true,
          },
        );
      }
    }

    return {
      scanned: page.page.length,
      migratedBodies,
      migratedOrigins,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** Paginated backfill: denormalizes `host` and `isBrief` onto existing `engagement` rows. */
export const migrateEngagementHostsBatch = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    numItems: v.optional(v.number()),
    autoContinue: v.optional(v.boolean()),
  },
  returns: v.object({
    scanned: v.number(),
    updated: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.max(
      1,
      Math.min(args.numItems ?? MIGRATE_ENGAGEMENT_BATCH, 200),
    );
    const page = await ctx.db
      .query("engagement")
      .paginate({ cursor: args.cursor ?? null, numItems });

    let updated = 0;
    for (const row of page.page) {
      if (row.host !== undefined || row.isBrief !== undefined) {
        continue;
      }
      const article = await ctx.db.get("articles", row.articleId);
      if (!article || article.userId !== row.userId) {
        continue;
      }
      const isBrief = article.origin === "brief";
      const normalized = isBrief ? null : normalizeSourceUrl(article.url);
      const host = normalized?.ok ? normalized.source.host : undefined;
      await ctx.db.patch("engagement", row._id, {
        isBrief,
        ...(host ? { host } : {}),
      });
      updated += 1;
    }

    if (args.autoContinue && !page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.maintenance.migrateEngagementHostsBatch,
        {
          cursor: page.continueCursor,
          numItems,
          autoContinue: true,
        },
      );
    }

    return {
      scanned: page.page.length,
      updated,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** One-command entry point to backfill `articleBodies`, legacy `origin`, and `engagement.host`. */
export const runStorageMigration = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(
      0,
      internal.maintenance.migrateArticleBodiesBatch,
      {
        cursor: null,
        autoContinue: true,
        chainEngagement: true,
      },
    );
    return null;
  },
});

/**
 * Daily cleanup of old (`>14d`) `origin: "found"` articles that were never saved,
 * highlighted, or read recently. Preserves the `finds` row (clearing its `articleId`)
 * so dismissed/seen URL deduplication keeps working.
 */
export const pruneStaleFoundArticles = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchIndex: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    deleted: v.number(),
    skipped: v.number(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return { scanned: 0, deleted: 0, skipped: 0, isDone: true };
    }
    const now = args.now ?? Date.now();
    const cutoff = now - STALE_FOUND_AGE_MS;
    const batchIndex = args.batchIndex ?? 0;

    const page = await ctx.db
      .query("articles")
      .withIndex("by_origin", (q) =>
        q.eq("origin", "found").lt("_creationTime", cutoff),
      )
      .order("asc")
      .paginate({ cursor: args.cursor ?? null, numItems: PRUNE_FOUND_BATCH });

    let deleted = 0;
    let skipped = 0;

    for (const article of page.page) {
      if (!article.userId) {
        await deleteArticleWithBody(ctx, article._id);
        deleted += 1;
        continue;
      }

      const userId = article.userId;
      const [highlights, engagement, matchingFind] = await Promise.all([
        ctx.db
          .query("highlights")
          .withIndex("by_user_and_article", (q) =>
            q.eq("userId", userId).eq("articleId", article._id),
          )
          .take(1),
        ctx.db
          .query("engagement")
          .withIndex("by_user_and_article", (q) =>
            q.eq("userId", userId).eq("articleId", article._id),
          )
          .unique(),
        ctx.db
          .query("finds")
          .withIndex("by_user_and_url", (q) =>
            q.eq("userId", userId).eq("url", article.url),
          )
          .unique(),
      ]);

      // Keep articles the user highlighted, recently read, or linked from a saved find.
      if (
        highlights.length > 0 ||
        (engagement && engagement.lastOpenedAt >= cutoff) ||
        matchingFind?.status === "saved"
      ) {
        skipped += 1;
        continue;
      }

      if (matchingFind && matchingFind.articleId === article._id) {
        await ctx.db.patch("finds", matchingFind._id, {
          articleId: undefined,
        });
      }

      await deleteArticleWithBody(ctx, article._id);
      await deleteSourceFromIndex(
        ctx,
        userId,
        sourceKeyFor("article", article._id),
      );
      deleted += 1;
    }

    if (!page.isDone && batchIndex + 1 < PRUNE_MAX_BATCHES_PER_RUN) {
      await ctx.scheduler.runAfter(
        0,
        internal.maintenance.pruneStaleFoundArticles,
        {
          cursor: page.continueCursor,
          batchIndex: batchIndex + 1,
          now,
        },
      );
    }

    return {
      scanned: page.page.length,
      deleted,
      skipped,
      isDone: page.isDone,
    };
  },
});

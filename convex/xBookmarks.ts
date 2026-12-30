import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import {
  X_SYNC_INTERVAL_MS,
  X_SYNC_LOCK_TIMEOUT_MS,
  X_SYNC_RETRY_MS,
} from "../shared/x-bookmarks";
import { saveArticleForUser, saveFields } from "./articles";
import {
  deleteArticleWithBody,
  readArticleBody,
  writeArticleBody,
} from "./lib/articleBodies";
import { requireUserId } from "./lib/auth";
import { isDevBackgroundCronsEnabled } from "./lib/devControls";
import {
  deleteSourceFromIndex,
  enqueueIndexingJob,
  sourceKeyFor,
} from "./searchIndex";

const CLAIM_BATCH = 12;

export const xConnectionStatusValidator = v.object({
  connected: v.literal(true),
  xUserId: v.string(),
  xUsername: v.string(),
  xName: v.optional(v.string()),
  syncEnabled: v.boolean(),
  lastSyncedAt: v.optional(v.number()),
  lastSyncAdded: v.optional(v.number()),
  lastError: v.optional(v.string()),
  syncingSince: v.optional(v.number()),
});

const internalConnectionValidator = v.object({
  _id: v.id("xConnections"),
  userId: v.string(),
  xUserId: v.string(),
  xUsername: v.string(),
  xName: v.optional(v.string()),
  encryptedAccessToken: v.string(),
  encryptedRefreshToken: v.optional(v.string()),
  tokenExpiresAt: v.number(),
  scope: v.string(),
  syncEnabled: v.boolean(),
  nextSyncAt: v.union(v.number(), v.null()),
  syncingSince: v.optional(v.number()),
  lastSyncedAt: v.optional(v.number()),
  lastSyncAdded: v.optional(v.number()),
  lastError: v.optional(v.string()),
});

export const status = query({
  args: {},
  returns: v.union(xConnectionStatusValidator, v.null()),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (!row) {
      return null;
    }
    return {
      connected: true as const,
      xUserId: row.xUserId,
      xUsername: row.xUsername,
      ...(row.xName ? { xName: row.xName } : {}),
      syncEnabled: row.syncEnabled,
      ...(row.lastSyncedAt !== undefined
        ? { lastSyncedAt: row.lastSyncedAt }
        : {}),
      ...(row.lastSyncAdded !== undefined
        ? { lastSyncAdded: row.lastSyncAdded }
        : {}),
      ...(row.lastError ? { lastError: row.lastError } : {}),
      ...(row.syncingSince !== undefined
        ? { syncingSince: row.syncingSince }
        : {}),
    };
  },
});

export const setSyncEnabled = mutation({
  args: { enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (!row) {
      throw new ConvexError("X account is not connected.");
    }
    const now = Date.now();
    await ctx.db.patch("xConnections", row._id, {
      syncEnabled: args.enabled,
      nextSyncAt: args.enabled ? now + X_SYNC_INTERVAL_MS : null,
      ...(args.enabled ? { lastError: undefined } : {}),
    });
    return null;
  },
});

export const saveConnection = internalMutation({
  args: {
    userId: v.string(),
    xUserId: v.string(),
    xUsername: v.string(),
    xName: v.optional(v.string()),
    encryptedAccessToken: v.string(),
    encryptedRefreshToken: v.optional(v.string()),
    tokenExpiresAt: v.number(),
    scope: v.string(),
    scheduleInitialSync: v.optional(v.boolean()),
  },
  returns: v.id("xConnections"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const shouldSchedule = args.scheduleInitialSync !== false;
    const existing = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    const fields = {
      xUserId: args.xUserId,
      xUsername: args.xUsername,
      xName: args.xName,
      encryptedAccessToken: args.encryptedAccessToken,
      encryptedRefreshToken: args.encryptedRefreshToken,
      tokenExpiresAt: args.tokenExpiresAt,
      scope: args.scope,
      syncEnabled: true,
      nextSyncAt: now + X_SYNC_INTERVAL_MS,
      syncingSince: shouldSchedule ? now : undefined,
      lastError: undefined,
    };

    let id: Id<"xConnections">;
    if (existing) {
      await ctx.db.patch("xConnections", existing._id, fields);
      id = existing._id;
    } else {
      id = await ctx.db.insert("xConnections", {
        userId: args.userId,
        ...fields,
      });
    }

    if (shouldSchedule) {
      await ctx.scheduler.runAfter(0, internal.xBookmarksAction.syncForUser, {
        userId: args.userId,
        expectedSyncingSince: now,
      });
    }

    return id;
  },
});

export const getInternalConnection = internalQuery({
  args: { userId: v.string() },
  returns: v.union(internalConnectionValidator, v.null()),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row) {
      return null;
    }
    return {
      _id: row._id,
      userId: row.userId,
      xUserId: row.xUserId,
      xUsername: row.xUsername,
      ...(row.xName ? { xName: row.xName } : {}),
      encryptedAccessToken: row.encryptedAccessToken,
      ...(row.encryptedRefreshToken
        ? { encryptedRefreshToken: row.encryptedRefreshToken }
        : {}),
      tokenExpiresAt: row.tokenExpiresAt,
      scope: row.scope,
      syncEnabled: row.syncEnabled,
      nextSyncAt: row.nextSyncAt,
      ...(row.syncingSince !== undefined
        ? { syncingSince: row.syncingSince }
        : {}),
      ...(row.lastSyncedAt !== undefined
        ? { lastSyncedAt: row.lastSyncedAt }
        : {}),
      ...(row.lastSyncAdded !== undefined
        ? { lastSyncAdded: row.lastSyncAdded }
        : {}),
      ...(row.lastError ? { lastError: row.lastError } : {}),
    };
  },
});

export const updateTokens = internalMutation({
  args: {
    userId: v.string(),
    encryptedAccessToken: v.string(),
    encryptedRefreshToken: v.optional(v.string()),
    tokenExpiresAt: v.number(),
    scope: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row) {
      return null;
    }
    await ctx.db.patch("xConnections", row._id, {
      encryptedAccessToken: args.encryptedAccessToken,
      ...(args.encryptedRefreshToken !== undefined
        ? { encryptedRefreshToken: args.encryptedRefreshToken }
        : {}),
      tokenExpiresAt: args.tokenExpiresAt,
      ...(args.scope !== undefined ? { scope: args.scope } : {}),
    });
    return null;
  },
});

export const beginManualSync = internalMutation({
  args: { userId: v.string() },
  returns: v.union(
    v.object({
      status: v.literal("started"),
      expectedSyncingSince: v.number(),
    }),
    v.object({ status: v.literal("already_syncing") }),
    v.object({ status: v.literal("not_connected") }),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row) {
      return { status: "not_connected" as const };
    }
    const now = Date.now();
    if (
      row.syncingSince !== undefined &&
      now - row.syncingSince < X_SYNC_LOCK_TIMEOUT_MS
    ) {
      return { status: "already_syncing" as const };
    }
    await ctx.db.patch("xConnections", row._id, {
      syncingSince: now,
      lastError: undefined,
    });
    return { status: "started" as const, expectedSyncingSince: now };
  },
});

export const claimDue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return 0;
    }
    const now = Date.now();
    // gt(0) skips rows where nextSyncAt is null (null sorts before numbers in Convex indexes).
    const due = await ctx.db
      .query("xConnections")
      .withIndex("by_syncEnabled_and_nextSyncAt", (q) =>
        q.eq("syncEnabled", true).gt("nextSyncAt", 0).lte("nextSyncAt", now),
      )
      .take(CLAIM_BATCH);

    let scheduled = 0;
    for (const row of due) {
      if (
        row.syncingSince !== undefined &&
        now - row.syncingSince < X_SYNC_LOCK_TIMEOUT_MS
      ) {
        continue;
      }
      await ctx.db.patch("xConnections", row._id, {
        syncingSince: now,
        nextSyncAt: now + X_SYNC_INTERVAL_MS,
      });
      await ctx.scheduler.runAfter(0, internal.xBookmarksAction.syncForUser, {
        userId: row.userId,
        expectedSyncingSince: now,
      });
      scheduled += 1;
    }
    return scheduled;
  },
});

export const findSyncedTweetIds = internalQuery({
  args: {
    userId: v.string(),
    tweetIds: v.array(v.string()),
  },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const found: string[] = [];
    const limited = args.tweetIds.slice(0, 100);
    for (const tweetId of limited) {
      const row = await ctx.db
        .query("xSyncedBookmarks")
        .withIndex("by_user_and_tweetId", (q) =>
          q.eq("userId", args.userId).eq("tweetId", tweetId),
        )
        .unique();
      if (row) {
        found.push(tweetId);
      }
    }
    return found;
  },
});

export const saveImportedBookmark = internalMutation({
  args: {
    userId: v.string(),
    tweetId: v.string(),
    articles: v.array(v.object(saveFields)),
    syncedAt: v.number(),
  },
  returns: v.object({ savedCount: v.number() }),
  handler: async (ctx, args) => {
    const existingSync = await ctx.db
      .query("xSyncedBookmarks")
      .withIndex("by_user_and_tweetId", (q) =>
        q.eq("userId", args.userId).eq("tweetId", args.tweetId),
      )
      .unique();
    if (existingSync) {
      return { savedCount: 0 };
    }

    const articleIds: Id<"articles">[] = [];
    let savedCount = 0;

    for (const article of args.articles) {
      const existingArticle = await ctx.db
        .query("articles")
        .withIndex("by_user_and_url", (q) =>
          q.eq("userId", args.userId).eq("url", article.url),
        )
        .unique();
      const alreadyInLibrary =
        existingArticle !== null &&
        existingArticle.origin !== "found";

      const id = await saveArticleForUser(ctx, args.userId, article, "bookmark");
      articleIds.push(id);
      if (!alreadyInLibrary) {
        savedCount += 1;
      }
    }

    await ctx.db.insert("xSyncedBookmarks", {
      userId: args.userId,
      tweetId: args.tweetId,
      articleIds,
      syncedAt: args.syncedAt,
    });

    return { savedCount };
  },
});

export const finishSync = internalMutation({
  args: {
    userId: v.string(),
    expectedSyncingSince: v.number(),
    added: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row || row.syncingSince !== args.expectedSyncingSince) {
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("xConnections", row._id, {
      syncingSince: undefined,
      lastSyncedAt: now,
      lastSyncAdded: args.added,
      lastError: undefined,
      nextSyncAt: row.syncEnabled ? now + X_SYNC_INTERVAL_MS : null,
    });
    return null;
  },
});

export const failSync = internalMutation({
  args: {
    userId: v.string(),
    expectedSyncingSince: v.number(),
    error: v.string(),
    authFailed: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row || row.syncingSince !== args.expectedSyncingSince) {
      return null;
    }
    const now = Date.now();
    await ctx.db.patch("xConnections", row._id, {
      syncingSince: undefined,
      lastError: args.error.slice(0, 300),
      ...(args.authFailed
        ? { syncEnabled: false, nextSyncAt: null }
        : row.syncEnabled
          ? { nextSyncAt: now + X_SYNC_RETRY_MS }
          : { nextSyncAt: null }),
    });
    return null;
  },
});

export const deleteConnection = internalMutation({
  args: { userId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("xConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (row) {
      await ctx.db.delete("xConnections", row._id);
    }
    return null;
  },
});

export const backfillBookmarkOrigins = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const synced = await ctx.db.query("xSyncedBookmarks").take(500);
    let updated = 0;
    for (const row of synced) {
      for (const articleId of row.articleIds) {
        const article = await ctx.db.get("articles", articleId);
        if (article && article.userId === row.userId && article.origin === "saved") {
          await ctx.db.patch("articles", article._id, { origin: "bookmark" });
          updated += 1;
        }
      }
    }
    return updated;
  },
});

export const listFallbackBookmarks = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      articleId: v.id("articles"),
      userId: v.string(),
      url: v.string(),
      bodyHtml: v.string(),
      wordCount: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const connections = await ctx.db.query("xConnections").take(50);
    const candidates: Array<{
      articleId: Id<"articles">;
      userId: string;
      url: string;
      bodyHtml: string;
      wordCount: number;
    }> = [];

    for (const conn of connections) {
      const rows = await ctx.db
        .query("articles")
        .withIndex("by_user_and_origin", (q) =>
          q.eq("userId", conn.userId).eq("origin", "bookmark"),
        )
        .order("desc")
        .take(200);
      for (const row of rows) {
        if (row.source === "x.com" && row.wordCount <= 80) {
          candidates.push({
            articleId: row._id,
            userId: conn.userId,
            url: row.url,
            bodyHtml: await readArticleBody(ctx, row),
            wordCount: row.wordCount,
          });
        }
      }
    }
    return candidates;
  },
});

export const replaceFallbackBookmark = internalMutation({
  args: {
    articleId: v.id("articles"),
    userId: v.string(),
    article: v.object(saveFields),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const stub = await ctx.db.get("articles", args.articleId);
    if (!stub || stub.userId !== args.userId) {
      return false;
    }

    const existingWithUrl = await ctx.db
      .query("articles")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", args.userId).eq("url", args.article.url),
      )
      .unique();

    if (existingWithUrl && existingWithUrl._id !== stub._id) {
      await deleteArticleWithBody(ctx, stub._id);
      await deleteSourceFromIndex(
        ctx,
        args.userId,
        sourceKeyFor("article", stub._id),
      );
      return true;
    }

    await ctx.db.patch("articles", stub._id, {
      url: args.article.url,
      title: args.article.title,
      author: args.article.author,
      source: args.article.source,
      publishedAt: args.article.publishedAt,
      excerpt: args.article.excerpt,
      imageUrl: args.article.imageUrl,
      bodyHtml: undefined,
      wordCount: args.article.wordCount,
    });
    await writeArticleBody(ctx, stub._id, args.article.bodyHtml);
    await enqueueIndexingJob(ctx, {
      userId: args.userId,
      targetKind: "article",
      articleId: stub._id,
    });
    return true;
  },
});

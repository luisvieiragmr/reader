"use node";

import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { action, env, internalAction } from "./_generated/server";
import {
  buildBookmarkImportPlan,
  X_API_BASE_URL,
  X_INCREMENTAL_PAGE_SIZE,
  X_INCREMENTAL_PROBE_SIZE,
  X_INCREMENTAL_SYNC_LIMIT,
  X_INITIAL_SYNC_LIMIT,
  X_REVOKE_URL,
  X_TOKEN_REFRESH_BUFFER_MS,
  X_TOKEN_URL,
  type XArticlePayload,
  type XBookmarksPage,
  type XMedia,
  type XTokenResponse,
  type XTweet,
  type XUser,
} from "../shared/x-bookmarks";
import { decryptXToken, encryptXToken } from "../shared/x-crypto";
import { requireUserId } from "./lib/auth";

const EXTRACTION_CONCURRENCY = 4;
const X_FETCH_TIMEOUT_MS = 15_000;

class XAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XAuthError";
  }
}

class XRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XRateLimitError";
  }
}

function requireXConfig() {
  const clientId = env.X_CLIENT_ID?.trim();
  const encryptionKey = env.X_TOKEN_ENCRYPTION_KEY?.trim();
  if (!clientId) {
    throw new ConvexError("X_CLIENT_ID is not configured on Convex.");
  }
  if (!encryptionKey || encryptionKey.length < 32) {
    throw new ConvexError(
      "X_TOKEN_ENCRYPTION_KEY (at least 32 characters) is not configured on Convex.",
    );
  }
  return {
    clientId,
    clientSecret: env.X_CLIENT_SECRET?.trim() || undefined,
    encryptionKey,
  };
}

function xTokenAuthHeaders(
  clientId: string,
  clientSecret?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (clientSecret) {
    const basic = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString(
      "base64",
    );
    headers.Authorization = `Basic ${basic}`;
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), X_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function extractXErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") {
    return fallback;
  }
  const obj = payload as Record<string, unknown>;
  if (typeof obj.error_description === "string" && obj.error_description.trim()) {
    return obj.error_description.trim();
  }
  if (typeof obj.detail === "string" && obj.detail.trim()) {
    return obj.detail.trim();
  }
  if (typeof obj.title === "string" && obj.title.trim()) {
    return obj.title.trim();
  }
  if (typeof obj.error === "string" && obj.error.trim()) {
    return obj.error.trim();
  }
  return fallback;
}

async function exchangeAuthorizationCode(params: {
  clientId: string;
  clientSecret?: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<XTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  });
  if (!params.clientSecret) {
    body.set("client_id", params.clientId);
  }

  const response = await fetchWithTimeout(X_TOKEN_URL, {
    method: "POST",
    headers: xTokenAuthHeaders(params.clientId, params.clientSecret),
    body: body.toString(),
  });
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw new ConvexError(
      extractXErrorMessage(
        payload,
        `X token exchange failed (${response.status}).`,
      ),
    );
  }
  const data = payload as Partial<XTokenResponse> | null;
  if (!data?.access_token || typeof data.access_token !== "string") {
    throw new ConvexError("X did not return an access token.");
  }
  return {
    token_type: data.token_type ?? "bearer",
    expires_in:
      typeof data.expires_in === "number" && Number.isFinite(data.expires_in)
        ? data.expires_in
        : 7200,
    access_token: data.access_token,
    scope: data.scope ?? "",
    ...(typeof data.refresh_token === "string"
      ? { refresh_token: data.refresh_token }
      : {}),
  };
}

async function refreshAccessToken(params: {
  clientId: string;
  clientSecret?: string;
  refreshToken: string;
}): Promise<XTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
  });
  if (!params.clientSecret) {
    body.set("client_id", params.clientId);
  }

  const response = await fetchWithTimeout(X_TOKEN_URL, {
    method: "POST",
    headers: xTokenAuthHeaders(params.clientId, params.clientSecret),
    body: body.toString(),
  });
  const payload = await parseJsonSafe(response);
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new XAuthError(
      "X authorization expired. Reconnect your X account in Settings.",
    );
  }
  if (!response.ok) {
    throw new Error(
      extractXErrorMessage(
        payload,
        `X token refresh failed (${response.status}).`,
      ),
    );
  }
  const data = payload as Partial<XTokenResponse> | null;
  if (!data?.access_token || typeof data.access_token !== "string") {
    throw new Error("X did not return a refreshed access token.");
  }
  return {
    token_type: data.token_type ?? "bearer",
    expires_in:
      typeof data.expires_in === "number" && Number.isFinite(data.expires_in)
        ? data.expires_in
        : 7200,
    access_token: data.access_token,
    scope: data.scope,
    ...(typeof data.refresh_token === "string"
      ? { refresh_token: data.refresh_token }
      : {}),
  };
}

async function fetchAuthenticatedXUser(accessToken: string): Promise<XUser> {
  const response = await fetchWithTimeout(
    `${X_API_BASE_URL}/users/me?user.fields=username,name`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw new ConvexError(
      extractXErrorMessage(
        payload,
        `Could not read X account profile (${response.status}).`,
      ),
    );
  }
  const data = (payload as { data?: Partial<XUser> } | null)?.data;
  if (!data?.id || !data.username) {
    throw new ConvexError("X returned an incomplete user profile.");
  }
  return {
    id: data.id,
    username: data.username,
    ...(typeof data.name === "string" && data.name.trim()
      ? { name: data.name.trim() }
      : {}),
  };
}

async function fetchBookmarksPage(params: {
  xUserId: string;
  accessToken: string;
  maxResults: number;
  paginationToken?: string;
}): Promise<XBookmarksPage> {
  const url = new URL(`${X_API_BASE_URL}/users/${params.xUserId}/bookmarks`);
  url.searchParams.set("max_results", String(params.maxResults));
  // Omit expansions (author_id, media_keys) because X pay-per-use bills every
  // expanded user/media object separately (e.g. $0.01/user).
  url.searchParams.set("tweet.fields", "created_at,entities,note_tweet,article");
  if (params.paginationToken) {
    url.searchParams.set("pagination_token", params.paginationToken);
  }

  const response = await fetchWithTimeout(url.toString(), {
    headers: { Authorization: `Bearer ${params.accessToken}` },
  });
  const payload = await parseJsonSafe(response);

  if (response.status === 401 || response.status === 403) {
    throw new XAuthError(
      extractXErrorMessage(
        payload,
        "X authorization expired. Reconnect your X account in Settings.",
      ),
    );
  }
  if (response.status === 429) {
    throw new XRateLimitError(
      "X rate limit reached. Sync will retry automatically.",
    );
  }
  if (!response.ok) {
    throw new Error(
      extractXErrorMessage(
        payload,
        `X bookmarks request failed (${response.status}).`,
      ),
    );
  }
  return (payload as XBookmarksPage | null) ?? {};
}

async function revokeXToken(params: {
  clientId: string;
  clientSecret?: string;
  token: string;
  tokenTypeHint: "refresh_token" | "access_token";
}): Promise<void> {
  const body = new URLSearchParams({
    token: params.token,
    token_type_hint: params.tokenTypeHint,
  });
  if (!params.clientSecret) {
    body.set("client_id", params.clientId);
  }
  await fetchWithTimeout(X_REVOKE_URL, {
    method: "POST",
    headers: xTokenAuthHeaders(params.clientId, params.clientSecret),
    body: body.toString(),
  }).catch(() => {});
}

export const completeConnect = action({
  args: {
    code: v.string(),
    codeVerifier: v.string(),
    redirectUri: v.string(),
  },
  returns: v.object({
    xUsername: v.string(),
    xName: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const config = requireXConfig();

    const tokens = await exchangeAuthorizationCode({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code: args.code,
      codeVerifier: args.codeVerifier,
      redirectUri: args.redirectUri,
    });
    const xUser = await fetchAuthenticatedXUser(tokens.access_token);

    const encryptedAccessToken = encryptXToken(
      tokens.access_token,
      config.encryptionKey,
    );
    const encryptedRefreshToken = tokens.refresh_token
      ? encryptXToken(tokens.refresh_token, config.encryptionKey)
      : undefined;

    await ctx.runMutation(internal.xBookmarks.saveConnection, {
      userId,
      xUserId: xUser.id,
      xUsername: xUser.username,
      ...(xUser.name ? { xName: xUser.name } : {}),
      encryptedAccessToken,
      ...(encryptedRefreshToken ? { encryptedRefreshToken } : {}),
      tokenExpiresAt: Date.now() + tokens.expires_in * 1000,
      scope: tokens.scope ?? "",
    });

    return {
      xUsername: xUser.username,
      ...(xUser.name ? { xName: xUser.name } : {}),
    };
  },
});

export const disconnect = action({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const connection = await ctx.runQuery(
      internal.xBookmarks.getInternalConnection,
      { userId },
    );
    if (!connection) {
      return null;
    }

    try {
      const config = requireXConfig();
      const tokenToRevoke = connection.encryptedRefreshToken
        ? {
            token: decryptXToken(
              connection.encryptedRefreshToken,
              config.encryptionKey,
            ),
            hint: "refresh_token" as const,
          }
        : {
            token: decryptXToken(
              connection.encryptedAccessToken,
              config.encryptionKey,
            ),
            hint: "access_token" as const,
          };
      await revokeXToken({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        token: tokenToRevoke.token,
        tokenTypeHint: tokenToRevoke.hint,
      });
    } catch {
      // Always complete local disconnect even if revocation fails.
    }

    await ctx.runMutation(internal.xBookmarks.deleteConnection, { userId });
    return null;
  },
});

export const syncNow = action({
  args: {},
  returns: v.object({
    added: v.number(),
    scanned: v.number(),
    alreadySyncing: v.boolean(),
  }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const claim = await ctx.runMutation(internal.xBookmarks.beginManualSync, {
      userId,
    });
    if (claim.status === "not_connected") {
      throw new ConvexError("Connect your X account first.");
    }
    if (claim.status === "already_syncing") {
      return { added: 0, scanned: 0, alreadySyncing: true };
    }
    const result = await executeSyncForUser(
      ctx,
      userId,
      claim.expectedSyncingSince,
      true,
    );
    return { ...result, alreadySyncing: false };
  },
});

export const syncForUser = internalAction({
  args: {
    userId: v.string(),
    expectedSyncingSince: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await executeSyncForUser(
      ctx,
      args.userId,
      args.expectedSyncingSince,
      false,
    );
    return null;
  },
});

type QueuedTweet = {
  tweet: XTweet;
  author?: XUser;
  mediaList: XMedia[];
};

async function executeSyncForUser(
  ctx: ActionCtx,
  userId: string,
  expectedSyncingSince: number,
  rethrowError: boolean,
): Promise<{ added: number; scanned: number }> {
  const connection = await ctx.runQuery(
    internal.xBookmarks.getInternalConnection,
    { userId },
  );
  if (!connection || connection.syncingSince !== expectedSyncingSince) {
    return { added: 0, scanned: 0 };
  }

  try {
    const config = requireXConfig();
    let accessToken = decryptXToken(
      connection.encryptedAccessToken,
      config.encryptionKey,
    );
    let refreshToken = connection.encryptedRefreshToken
      ? decryptXToken(connection.encryptedRefreshToken, config.encryptionKey)
      : undefined;
    let refreshedThisRun = false;

    async function refreshNow(): Promise<void> {
      if (!refreshToken) {
        throw new XAuthError(
          "X authorization expired. Reconnect your X account in Settings.",
        );
      }
      const next = await refreshAccessToken({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        refreshToken,
      });
      accessToken = next.access_token;
      if (next.refresh_token) {
        refreshToken = next.refresh_token;
      }
      refreshedThisRun = true;
      await ctx.runMutation(internal.xBookmarks.updateTokens, {
        userId,
        encryptedAccessToken: encryptXToken(accessToken, config.encryptionKey),
        ...(refreshToken
          ? {
              encryptedRefreshToken: encryptXToken(
                refreshToken,
                config.encryptionKey,
              ),
            }
          : {}),
        tokenExpiresAt: Date.now() + next.expires_in * 1000,
        ...(next.scope ? { scope: next.scope } : {}),
      });
    }

    if (connection.tokenExpiresAt <= Date.now() + X_TOKEN_REFRESH_BUFFER_MS) {
      await refreshNow();
    }

    const isIncremental = connection.lastSyncedAt !== undefined;
    const maxItems = isIncremental
      ? X_INCREMENTAL_SYNC_LIMIT
      : X_INITIAL_SYNC_LIMIT;
    const toImport: QueuedTweet[] = [];
    let paginationToken: string | undefined;
    let scanned = 0;
    let pageIndex = 0;

    while (toImport.length < maxItems) {
      const remaining = maxItems - toImport.length;
      const pageSize = isIncremental
        ? pageIndex === 0
          ? X_INCREMENTAL_PROBE_SIZE
          : Math.min(X_INCREMENTAL_PAGE_SIZE, remaining)
        : Math.min(X_INITIAL_SYNC_LIMIT, remaining);
      pageIndex += 1;

      let page: XBookmarksPage;
      try {
        page = await fetchBookmarksPage({
          xUserId: connection.xUserId,
          accessToken,
          maxResults: pageSize,
          paginationToken,
        });
      } catch (error) {
        if (error instanceof XAuthError && !refreshedThisRun && refreshToken) {
          await refreshNow();
          page = await fetchBookmarksPage({
            xUserId: connection.xUserId,
            accessToken,
            maxResults: pageSize,
            paginationToken,
          });
        } else {
          throw error;
        }
      }

      const tweets = page.data ?? [];
      if (tweets.length === 0) {
        break;
      }
      scanned += tweets.length;

      const usersById = new Map<string, XUser>();
      for (const user of page.includes?.users ?? []) {
        usersById.set(user.id, user);
      }
      const mediaByKey = new Map<string, XMedia>();
      for (const media of page.includes?.media ?? []) {
        mediaByKey.set(media.media_key, media);
      }

      const alreadySynced = new Set<string>(
        await ctx.runQuery(internal.xBookmarks.findSyncedTweetIds, {
          userId,
          tweetIds: tweets.map((tweet) => tweet.id),
        }),
      );

      let hitSynced = false;
      for (const tweet of tweets) {
        if (alreadySynced.has(tweet.id)) {
          hitSynced = true;
          if (isIncremental) {
            break;
          }
          continue;
        }
        const mediaList = (tweet.attachments?.media_keys ?? [])
          .map((key) => mediaByKey.get(key))
          .filter((item): item is XMedia => item !== undefined);
        toImport.push({
          tweet,
          author: tweet.author_id ? usersById.get(tweet.author_id) : undefined,
          mediaList,
        });
        if (toImport.length >= maxItems) {
          break;
        }
      }

      if (hitSynced && isIncremental) {
        break;
      }
      paginationToken = page.meta?.next_token;
      if (!paginationToken) {
        break;
      }
    }

    const added = await importQueuedBookmarks(ctx, userId, toImport);

    await ctx.runMutation(internal.xBookmarks.finishSync, {
      userId,
      expectedSyncingSince,
      added,
    });

    return { added, scanned };
  } catch (error) {
    const authFailed = error instanceof XAuthError;
    const message =
      error instanceof ConvexError
        ? typeof error.data === "string"
          ? error.data
          : error.message
        : error instanceof Error && error.message
          ? error.message
          : "Could not sync X bookmarks.";

    console.error("X bookmarks sync failed", message);
    await ctx.runMutation(internal.xBookmarks.failSync, {
      userId,
      expectedSyncingSince,
      error: message,
      authFailed,
    });

    if (rethrowError) {
      if (error instanceof ConvexError) {
        throw error;
      }
      throw new ConvexError(message);
    }
    return { added: 0, scanned: 0 };
  }
}

async function importQueuedBookmarks(
  ctx: ActionCtx,
  userId: string,
  items: QueuedTweet[],
): Promise<number> {
  if (items.length === 0) {
    return 0;
  }

  const [
    { extractArticle },
    { extractArticlesViaExa },
    { fetchPublicArticle },
    { toConvexArticle },
  ] = await Promise.all([
    import("../src/lib/extract-article"),
    import("../src/lib/extract-article-exa"),
    import("../src/lib/fetch-public-article"),
    import("../src/lib/materialize-finds"),
  ]);

  // Process oldest-first so newest bookmarks land at the top of Saved.
  const ordered = [...items].reverse();
  const plans = ordered.map(({ tweet, author, mediaList }) =>
    buildBookmarkImportPlan(tweet, author, mediaList),
  );
  const queue = plans.map((plan, index) => ({ plan, index }));
  const extractedByIndex: Array<XArticlePayload[]> = plans.map(() => []);
  const failedExternalLinks: Array<{ index: number; url: string }> = [];

  const workerCount = Math.min(EXTRACTION_CONCURRENCY, queue.length);

  async function worker() {
    for (;;) {
      const next = queue.shift();
      if (!next) return;
      for (const externalUrl of next.plan.externalUrls) {
        try {
          const extracted = await extractArticle(externalUrl, fetchPublicArticle);
          extractedByIndex[next.index].push(toConvexArticle(extracted));
        } catch (error) {
          failedExternalLinks.push({ index: next.index, url: externalUrl });
          console.warn(
            "Direct extraction failed for X bookmark link, will try Exa fallback",
            externalUrl,
            error instanceof Error ? error.message : "unknown error",
          );
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (failedExternalLinks.length > 0 && env.EXA_API_KEY) {
    const recovered = await extractArticlesViaExa(
      failedExternalLinks.map((entry) => entry.url),
      env.EXA_API_KEY,
    );
    for (const entry of failedExternalLinks) {
      const article = recovered.get(entry.url);
      if (article) {
        extractedByIndex[entry.index].push(toConvexArticle(article));
      }
    }
  }

  let totalAdded = 0;
  const syncedAt = Date.now();
  for (let i = 0; i < plans.length; i += 1) {
    const plan = plans[i];
    const articles = extractedByIndex[i];
    if (articles.length === 0 || plan.shouldAlwaysSavePost) {
      articles.push(plan.postArticle);
    }
    const result = await ctx.runMutation(
      internal.xBookmarks.saveImportedBookmark,
      {
        userId,
        tweetId: plan.tweetId,
        articles,
        syncedAt,
      },
    );
    totalAdded += result.savedCount;
  }

  return totalAdded;
}

const MARKDOWN_LINK_RE = /\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;
const NON_ARTICLE_EXT_RE =
  /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|ico|mp4|mov|webm|m4v|mp3|wav|ogg|m4a|zip|tar|gz|dmg|exe)(?:$|\?)/i;

function firstExternalMarkdownUrl(bodyHtml: string): string | null {
  for (const match of bodyHtml.matchAll(MARKDOWN_LINK_RE)) {
    const raw = match[1];
    try {
      const parsed = new URL(raw);
      if (
        /^(?:(?:www|mobile|m|pic)\.)?(?:x|twitter)\.com$/i.test(
          parsed.hostname,
        ) ||
        /^t\.co$/i.test(parsed.hostname) ||
        NON_ARTICLE_EXT_RE.test(parsed.pathname)
      ) {
        continue;
      }
      parsed.hash = "";
      return parsed.toString();
    } catch {
      continue;
    }
  }
  return null;
}

type FallbackBookmarkCandidate = {
  articleId: Id<"articles">;
  userId: string;
  url: string;
  bodyHtml: string;
  wordCount: number;
};

export const repairFallbackBookmarks = internalAction({
  args: {},
  returns: v.object({
    checked: v.number(),
    repaired: v.number(),
  }),
  handler: async (ctx) => {
    const candidates: FallbackBookmarkCandidate[] = await ctx.runQuery(
      internal.xBookmarks.listFallbackBookmarks,
      {},
    );
    const targets = candidates
      .map((item: FallbackBookmarkCandidate) => ({
        ...item,
        externalUrl: firstExternalMarkdownUrl(item.bodyHtml),
      }))
      .filter(
        (
          item,
        ): item is FallbackBookmarkCandidate & { externalUrl: string } =>
          item.externalUrl !== null,
      );

    if (targets.length === 0) {
      return { checked: candidates.length, repaired: 0 };
    }

    const [
      { extractArticle },
      { extractArticlesViaExa },
      { fetchPublicArticle },
      { toConvexArticle },
    ] = await Promise.all([
      import("../src/lib/extract-article"),
      import("../src/lib/extract-article-exa"),
      import("../src/lib/fetch-public-article"),
      import("../src/lib/materialize-finds"),
    ]);

    const extractedByUrl = new Map<string, XArticlePayload>();
    const failedUrls: string[] = [];

    for (const target of targets) {
      if (extractedByUrl.has(target.externalUrl)) continue;
      try {
        const direct = await extractArticle(
          target.externalUrl,
          fetchPublicArticle,
        );
        extractedByUrl.set(target.externalUrl, toConvexArticle(direct));
      } catch {
        failedUrls.push(target.externalUrl);
      }
    }

    if (failedUrls.length > 0 && env.EXA_API_KEY) {
      const recovered = await extractArticlesViaExa(
        failedUrls,
        env.EXA_API_KEY,
      );
      for (const [url, article] of recovered.entries()) {
        extractedByUrl.set(url, toConvexArticle(article));
      }
    }

    let repaired = 0;
    for (const target of targets) {
      const article = extractedByUrl.get(target.externalUrl);
      if (!article) continue;
      const ok: boolean = await ctx.runMutation(
        internal.xBookmarks.replaceFallbackBookmark,
        {
          articleId: target.articleId,
          userId: target.userId,
          article,
        },
      );
      if (ok) {
        repaired += 1;
      }
    }

    return { checked: targets.length, repaired };
  },
});

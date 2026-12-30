"use node";

import { v } from "convex/values";
import type { SourceFetchUpdate } from "../shared/feed-discovery";
import {
  COLLECT_RETRY_MS,
  normalizeSourceUrl,
  type SourceLink,
} from "../shared/settings";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { env, internalAction } from "./_generated/server";

type CollectUser = {
  userId: string;
  topics: string[];
  adjacentTopics: Array<{ label: string; rationale?: string; searchQuery?: string }>;
  mutedTopics: string[];
  sources: SourceLink[];
};

export const runForUser = internalAction({
  args: {
    userId: v.string(),
    expectedNextRunAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      const apiKey = env.EXA_API_KEY;
      if (!apiKey) {
        throw new Error("EXA_API_KEY is missing.");
      }
      const user: CollectUser | null = await ctx.runQuery(
        internal.settings.forCollect,
        {
          userId: args.userId,
          expectedNextRunAt: args.expectedNextRunAt,
        },
      );
      if (!user) {
        return null;
      }
      await collectUser(ctx, user, apiKey, env.OPENAI_API_KEY);
    } catch (error) {
      console.error(
        "Collect finds failed",
        error instanceof Error ? error.message : "unknown error",
      );
      await ctx.runMutation(internal.settings.advanceNextRun, {
        userId: args.userId,
        expectedNextRunAt: args.expectedNextRunAt,
        nextRunAt: Date.now() + COLLECT_RETRY_MS,
      });
    }
    return null;
  },
});

function excludePendingUrls(
  knownUrls: string[],
  pendingUrls: string[],
): string[] {
  if (pendingUrls.length === 0) {
    return knownUrls;
  }
  const pendingSet = new Set<string>();
  for (const url of pendingUrls) {
    pendingSet.add(url);
    const normalized = normalizeSourceUrl(url);
    if (normalized.ok) {
      pendingSet.add(normalized.source.url);
    }
  }
  return knownUrls.filter((url) => {
    if (pendingSet.has(url)) {
      return false;
    }
    const normalized = normalizeSourceUrl(url);
    return !(normalized.ok && pendingSet.has(normalized.source.url));
  });
}

function toSourceStatusUpdates(updates: SourceFetchUpdate[]) {
  return updates.map((update) => ({
    url: update.url,
    kind: update.kind,
    feedUrl: update.feedUrl ?? null,
    lastFetchedAt: update.lastFetchedAt,
    lastError: update.lastError ?? null,
    itemCount: update.itemCount,
  }));
}

async function collectUser(
  ctx: ActionCtx,
  user: CollectUser,
  apiKey: string,
  openaiApiKey?: string,
) {
  const now = Date.now();
  const [{ searchFindsDetailed }, { materializeFinds }] = await Promise.all([
    import("../shared/search-finds"),
    import("../src/lib/materialize-finds"),
  ]);
  const [knownUrls, hostAffinity, pending, tasteProfile] = await Promise.all([
    ctx.runQuery(internal.finds.knownUrlsForUser, { userId: user.userId }),
    ctx.runQuery(internal.finds.hostAffinityForUser, { userId: user.userId }),
    ctx.runQuery(internal.finds.pendingForUser, { userId: user.userId }),
    ctx
      .runQuery(internal.finds.tasteProfileForUser, {
        userId: user.userId,
        now,
      })
      .catch(() => undefined),
  ]);
  const filteredKnownUrls = excludePendingUrls(knownUrls, pending);
  const result = await searchFindsDetailed({
    apiKey,
    ...(openaiApiKey ? { openaiApiKey } : {}),
    topics: user.topics,
    ...(user.adjacentTopics.length > 0
      ? { adjacentTopics: user.adjacentTopics }
      : {}),
    ...(user.mutedTopics.length > 0 ? { mutedTopics: user.mutedTopics } : {}),
    sources: user.sources,
    hostAffinity,
    ...(tasteProfile ? { tasteProfile } : {}),
    knownUrls: filteredKnownUrls,
    now,
  });
  if (result.sourceUpdates.length > 0) {
    await ctx.runMutation(internal.settings.recordSourceStatusForUser, {
      userId: user.userId,
      updates: toSourceStatusUpdates(result.sourceUpdates),
    });
  }
  await materializeFinds(
    [
      ...result.articles.map((article) => ({
        url: article.url,
        score: article.score,
        ...(article.discoveryKind ? { discoveryKind: article.discoveryKind } : {}),
        ...(article.discoveryNote ? { discoveryNote: article.discoveryNote } : {}),
      })),
      ...pending.map((url) => ({ url })),
    ],
    (article) =>
      ctx.runMutation(internal.finds.storeExtractedForUser, {
        userId: user.userId,
        article,
      }),
    { knownUrls: filteredKnownUrls },
  );
}

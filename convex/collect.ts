"use node";

import { v } from "convex/values";
import { COLLECT_RETRY_MS, type SourceLink } from "../shared/settings";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { env, internalAction } from "./_generated/server";

type CollectUser = {
  userId: string;
  topics: string[];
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
      await collectUser(ctx, user, apiKey);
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

async function collectUser(ctx: ActionCtx, user: CollectUser, apiKey: string) {
  const { searchFinds } = await import("../shared/search-finds");
  const { materializeFinds } = await import("../src/lib/materialize-finds");
  const articles = await searchFinds({
    apiKey,
    topics: user.topics,
    sources: user.sources,
  });
  const pending = await ctx.runQuery(internal.finds.pendingForUser, {
    userId: user.userId,
  });
  await materializeFinds(
    [...articles.map((article) => article.url), ...pending],
    (article) =>
      ctx.runMutation(internal.finds.storeExtractedForUser, {
        userId: user.userId,
        article,
      }),
  );
}

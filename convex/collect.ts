"use node";

import { v } from "convex/values";
import {
  COLLECT_RETRY_MS,
  DUE_BATCH,
  cadenceIntervalMs,
  type Cadence,
  type SourceLink,
} from "../shared/settings";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { env, internalAction } from "./_generated/server";

type DueUser = {
  userId: string;
  topics: string[];
  cadence: Cadence;
  nextRunAt: number;
  sources: SourceLink[];
};

export const run = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const apiKey = env.EXA_API_KEY;
    if (!apiKey) {
      throw new Error("EXA_API_KEY is missing.");
    }
    const now = Date.now();
    const due: DueUser[] = await ctx.runQuery(internal.settings.due, { now });
    for (const user of due) {
      const nextRunAt = await collectUser(ctx, user, now, apiKey);
      await ctx.runMutation(internal.settings.advanceNextRun, {
        userId: user.userId,
        expectedNextRunAt: user.nextRunAt,
        nextRunAt,
      });
    }
    if (due.length === DUE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.collect.run, {});
    }
    return null;
  },
});

async function collectUser(
  ctx: ActionCtx,
  user: DueUser,
  now: number,
  apiKey: string,
): Promise<number> {
  if (user.topics.length === 0 || user.sources.length === 0) {
    return now + cadenceIntervalMs(user.cadence);
  }
  try {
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
    return now + cadenceIntervalMs(user.cadence);
  } catch (error) {
    console.error(
      "Collect finds failed",
      error instanceof Error ? error.message : "unknown error",
    );
    return now + COLLECT_RETRY_MS;
  }
}

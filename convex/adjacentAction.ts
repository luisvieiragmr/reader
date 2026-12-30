"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { env, internalAction } from "./_generated/server";

export const runForUser = internalAction({
  args: {
    userId: v.string(),
    now: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const context = await ctx.runQuery(
      internal.learning.loadForAdjacentExpansion,
      { userId: args.userId },
    );
    if (!context.enabled) {
      return null;
    }
    const openaiKey = env.OPENAI_API_KEY;
    const exaKey = env.EXA_API_KEY;
    if (!openaiKey || !exaKey) {
      console.error(
        "Adjacent discovery skipped: OPENAI_API_KEY or EXA_API_KEY is missing.",
      );
      return null;
    }

    try {
      const {
        discoverAdjacentSourcesAndArticles,
        generateAdjacentHypotheses,
      } = await import("../shared/adjacent-discovery");

      const hypotheses = await generateAdjacentHypotheses({
        openaiApiKey: openaiKey,
        topics: context.topics,
        mutedTopics: context.mutedTopics,
        existingSuggestions: context.existingSuggestedTopics,
        recentReads: context.seedArticles,
      });

      const discovered = await discoverAdjacentSourcesAndArticles({
        exaApiKey: exaKey,
        seedArticles: context.seedArticles,
        hypotheses,
        excludeHosts: context.excludeHosts,
        knownUrls: context.knownUrls,
        now: args.now,
      });

      await ctx.runMutation(internal.learning.applyAdjacentDiscovery, {
        userId: args.userId,
        now: args.now,
        suggestedTopics: hypotheses.map((h) => ({
          label: h.label,
          rationale: h.rationale,
          searchQuery: h.searchQuery,
        })),
        suggestedSources: discovered.suggestedSources.map((s) => ({
          host: s.host,
          url: s.url,
          feedUrl: s.feedUrl,
          rationale: s.rationale,
        })),
      });
    } catch (error) {
      console.error(
        "Adjacent discovery failed",
        error instanceof Error ? error.message : "unknown error",
      );
    }

    return null;
  },
});

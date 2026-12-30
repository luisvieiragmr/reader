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
    const context = await ctx.runQuery(internal.learning.loadForExtraction, args);
    if (!context.enabled || context.candidates.length === 0) {
      return null;
    }
    const openaiKey = env.OPENAI_API_KEY;
    if (!openaiKey) {
      console.error("Interest learning skipped: OPENAI_API_KEY is missing.");
      return null;
    }

    try {
      const { extractArticleInterests } = await import(
        "../shared/interest-learning"
      );
      const extracted = await extractArticleInterests({
        apiKey: openaiKey,
        articles: context.candidates.map((candidate) => ({
          articleId: candidate.articleId,
          title: candidate.title,
          url: candidate.url,
          ...(candidate.source ? { source: candidate.source } : {}),
          ...(candidate.excerpt ? { excerpt: candidate.excerpt } : {}),
          ...(candidate.passages && candidate.passages.length > 0
            ? { passages: candidate.passages }
            : {}),
          reason: candidate.reason,
        })),
        existingTopics: context.existingTopics,
      });

      const byArticleId = new Map<string, (typeof context.candidates)[number]>(
        context.candidates.map((candidate) => [candidate.articleId, candidate]),
      );

      const items = extracted.flatMap((entry) => {
        const candidate = byArticleId.get(entry.articleId);
        if (!candidate) {
          return [];
        }
        return [
          {
            articleId: candidate.articleId,
            reason: candidate.reason,
            url: candidate.url,
            intentType: entry.intentType,
            topics: entry.topics,
          },
        ];
      });

      await ctx.runMutation(internal.learning.applyExtraction, {
        userId: args.userId,
        now: args.now,
        candidateIds: context.candidates.map((c) => c.candidateId),
        items,
      });
    } catch (error) {
      console.error(
        "Interest learning failed",
        error instanceof Error ? error.message : "unknown error",
      );
    }

    return null;
  },
});

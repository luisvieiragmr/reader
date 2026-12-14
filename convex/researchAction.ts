"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { env, internalAction } from "./_generated/server";
import { MIN_SUPPORT } from "../shared/research-signals";

export const runForUser = internalAction({
  args: {
    userId: v.string(),
    from: v.number(),
    to: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const context = await ctx.runQuery(internal.research.prepareContext, args);
    if (context === null) {
      return null;
    }
    try {
      const hasEnoughSignals = context.signals.length >= MIN_SUPPORT;
      if (
        context.disabled ||
        (!hasEnoughSignals && !context.canRunTopicRadar)
      ) {
        await ctx.runMutation(internal.research.complete, {
          ...args,
          status: "skipped",
        });
        return null;
      }
      const openaiKey = env.OPENAI_API_KEY;
      if (!openaiKey) {
        throw new Error("OPENAI_API_KEY is missing.");
      }
      const exaKey = env.EXA_API_KEY;
      if (!exaKey) {
        throw new Error("EXA_API_KEY is missing.");
      }
      const { planBrief } = await import("../shared/research-infer");
      const planned = await planBrief({
        apiKey: openaiKey,
        now: args.to,
        signals: context.signals,
        recentSubjects: context.recentSubjects,
        recentRuns: context.recentRuns,
        manualTopics: context.topics,
        learnedTopics: context.learnedTopics,
        mutedTopics: context.mutedTopics,
      });
      if (!planned) {
        await ctx.runMutation(internal.research.complete, {
          ...args,
          status: "skipped",
        });
        return null;
      }
      const matchingSignals = context.signals.filter((signal) =>
        planned.supportIds.includes(signal.articleId),
      );
      const supportIds = matchingSignals.map((signal) => signal.articleId);
      const supportArticles = matchingSignals.map((signal) => ({
        title: signal.title,
        url: signal.url,
        ...(signal.source ? { source: signal.source } : {}),
        ...(signal.excerpt ? { excerpt: signal.excerpt } : {}),
      }));
      const combinedTopics = [
        ...context.topics,
        ...context.learnedTopics,
      ];
      const { writeResearchArticle } = await import("../shared/research-search");
      const article = await writeResearchArticle({
        apiKey: exaKey,
        subject: planned.subject,
        slot: planned.slot,
        format: planned.format,
        supportArticles,
        topics: combinedTopics,
        recentSubjects: context.recentSubjects,
      });
      await ctx.runMutation(internal.research.complete, {
        ...args,
        status: "done",
        subject: planned.subject,
        domain: planned.domain,
        slot: planned.slot,
        format: planned.format,
        supportIds,
        article,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      console.error("Research brief failed", message);
      await ctx.runMutation(internal.research.fail, { ...args, error: message });
    }
    return null;
  },
});

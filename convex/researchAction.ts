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
    const signals = await ctx.runQuery(internal.research.prepare, args);
    if (signals === null) {
      return null;
    }
    try {
      if (signals.length < MIN_SUPPORT) {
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
      const { inferSubject } = await import("../shared/research-infer");
      const inferred = await inferSubject({ apiKey: openaiKey, signals });
      if (!inferred) {
        await ctx.runMutation(internal.research.complete, {
          ...args,
          status: "skipped",
        });
        return null;
      }
      const { writeResearchArticle } = await import("../shared/research-search");
      const article = await writeResearchArticle({
        apiKey: exaKey,
        subject: inferred.subject,
      });
      const supportIds = signals
        .filter((signal) => inferred.supportIds.includes(signal.articleId))
        .map((signal) => signal.articleId);
      await ctx.runMutation(internal.research.complete, {
        ...args,
        status: "done",
        subject: inferred.subject,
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

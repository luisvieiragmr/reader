import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { recordSignal } from "./activity";
import { enqueueLearningCandidate } from "./learning";
import { requireUserId } from "./lib/auth";
import { touchUserActivity } from "./settings";
import { normalizeSourceUrl } from "../shared/settings";

const FINISH_PROGRESS = 80;

export const record = mutation({
  args: {
    articleId: v.id("articles"),
    opened: v.boolean(),
    dwellMs: v.optional(v.number()),
    maxProgress: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const rawDwell = args.dwellMs ?? 0;
    const dwellMs = Math.round(rawDwell);
    if (!Number.isFinite(rawDwell) || dwellMs < 0) {
      throw new Error("Invalid dwell");
    }
    if (
      !Number.isInteger(args.maxProgress) ||
      args.maxProgress < 0 ||
      args.maxProgress > 100
    ) {
      throw new Error("Invalid progress");
    }

    const article = await ctx.db.get("articles", args.articleId);
    if (!article || article.userId !== userId) {
      return null;
    }

    const existing = await ctx.db
      .query("engagement")
      .withIndex("by_user_and_article", (q) =>
        q.eq("userId", userId).eq("articleId", args.articleId),
      )
      .unique();

    const now = Date.now();
    const isBrief = article.origin === "brief";
    const normalizedUrl = isBrief ? null : normalizeSourceUrl(article.url);
    const host = normalizedUrl?.ok ? normalizedUrl.source.host : undefined;
    // Reading a brief must not feed the subject of the next one.
    const signal = isBrief
      ? null
      : {
          userId,
          articleId: args.articleId,
          saved: false,
          opens: args.opened ? 1 : 0,
          dwellMs,
          maxProgress: args.maxProgress,
          now,
        };
    if (!existing) {
      if (!args.opened && args.maxProgress === 0) {
        return null;
      }
      await ctx.db.insert("engagement", {
        userId,
        articleId: args.articleId,
        firstOpenedAt: now,
        lastOpenedAt: now,
        openCount: args.opened ? 1 : 0,
        dwellMs,
        maxProgress: args.maxProgress,
        updatedAt: now,
        isBrief,
        ...(host ? { host } : {}),
      });
      await touchUserActivity(ctx, userId, now);
      if (signal) {
        await recordSignal(ctx, signal);
        if (args.maxProgress >= FINISH_PROGRESS) {
          await enqueueLearningCandidate(ctx, {
            userId,
            articleId: args.articleId,
            reason: "finished",
            now,
          });
        }
      }
      return null;
    }

    if (!args.opened && args.maxProgress <= existing.maxProgress) {
      return null;
    }

    const totalDwellMs = existing.dwellMs + dwellMs;
    const nextMaxProgress = Math.max(existing.maxProgress, args.maxProgress);
    const wasFinished = existing.maxProgress >= FINISH_PROGRESS;
    const isNowFinished = nextMaxProgress >= FINISH_PROGRESS;

    await ctx.db.patch("engagement", existing._id, {
      lastOpenedAt: args.opened ? now : existing.lastOpenedAt,
      openCount: existing.openCount + (args.opened ? 1 : 0),
      dwellMs: totalDwellMs,
      maxProgress: nextMaxProgress,
      updatedAt: now,
      ...(existing.isBrief === undefined ? { isBrief } : {}),
      ...(existing.host === undefined && host ? { host } : {}),
    });
    await touchUserActivity(ctx, userId, now);
    if (signal) {
      await recordSignal(ctx, signal);
      if (!wasFinished && isNowFinished) {
        await enqueueLearningCandidate(ctx, {
          userId,
          articleId: args.articleId,
          reason: "finished",
          now,
        });
      }
    }
    return null;
  },
});

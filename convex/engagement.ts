import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { recordSignal } from "./activity";
import { enqueueLearningCandidate } from "./learning";
import { requireUserId } from "./lib/auth";
import { touchUserActivity } from "./settings";

const FINISH_PROGRESS = 80;
const FINISH_DWELL_MS = 20_000;

export const record = mutation({
  args: {
    articleId: v.id("articles"),
    opened: v.boolean(),
    dwellMs: v.number(),
    maxProgress: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const dwellMs = Math.round(args.dwellMs);
    if (!Number.isFinite(args.dwellMs) || dwellMs < 0) {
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
    // Reading a brief must not feed the subject of the next one.
    const signal =
      article.origin === "brief"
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
      if (!args.opened && dwellMs === 0 && args.maxProgress === 0) {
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
      });
      await touchUserActivity(ctx, userId, now);
      if (signal) {
        await recordSignal(ctx, signal);
        if (args.maxProgress >= FINISH_PROGRESS && dwellMs >= FINISH_DWELL_MS) {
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

    if (!args.opened && dwellMs === 0 && args.maxProgress <= existing.maxProgress) {
      return null;
    }

    const totalDwellMs = existing.dwellMs + dwellMs;
    const nextMaxProgress = Math.max(existing.maxProgress, args.maxProgress);
    const wasFinished =
      existing.maxProgress >= FINISH_PROGRESS &&
      existing.dwellMs >= FINISH_DWELL_MS;
    const isNowFinished =
      nextMaxProgress >= FINISH_PROGRESS && totalDwellMs >= FINISH_DWELL_MS;

    await ctx.db.patch("engagement", existing._id, {
      lastOpenedAt: args.opened ? now : existing.lastOpenedAt,
      openCount: existing.openCount + (args.opened ? 1 : 0),
      dwellMs: totalDwellMs,
      maxProgress: nextMaxProgress,
      updatedAt: now,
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

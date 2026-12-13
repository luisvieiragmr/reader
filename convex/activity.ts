import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { MIN_SUPPORT, rankSignals } from "../shared/research-signals";

const HOUR_MS = 60 * 60 * 1000;
const IDLE_SIGNAL_CHECK_LIMIT = 20;

export const RESEARCH_INTERVAL_MS = 24 * HOUR_MS;
export const RESEARCH_RETRY_MS = HOUR_MS;
export const RESEARCH_LOOKBACK_MS = 7 * 24 * HOUR_MS;
export const MAX_RESEARCH_ATTEMPTS = 3;

type SignalInput = {
  userId: string;
  articleId: Id<"articles">;
  saved: boolean;
  opens: number;
  dwellMs: number;
  maxProgress: number;
  now: number;
};

/** Add a save or a read to the person's open window and arm the next brief. */
export async function recordSignal(ctx: MutationCtx, input: SignalInput) {
  const activity = await ctx.db
    .query("activity")
    .withIndex("by_user", (q) => q.eq("userId", input.userId))
    .unique();

  let windowStart: number;
  if (!activity) {
    windowStart = input.now;
    await ctx.db.insert("activity", {
      userId: input.userId,
      windowStart,
      researchFrom: input.now,
      researchDueAt: input.now + RESEARCH_INTERVAL_MS,
      claimedAt: null,
      idle: false,
      attempts: 0,
    });
  } else {
    const lookbackStart = Math.max(
      activity.researchFrom,
      input.now - RESEARCH_LOOKBACK_MS,
    );
    windowStart =
      activity.idle && activity.windowStart < lookbackStart
        ? input.now
        : activity.windowStart;
  }

  const existing = await ctx.db
    .query("signals")
    .withIndex("by_user_and_windowStart_and_article", (q) =>
      q
        .eq("userId", input.userId)
        .eq("windowStart", windowStart)
        .eq("articleId", input.articleId),
    )
    .unique();
  if (existing) {
    await ctx.db.patch("signals", existing._id, {
      saved: existing.saved || input.saved,
      opens: existing.opens + input.opens,
      dwellMs: existing.dwellMs + input.dwellMs,
      maxProgress: Math.max(existing.maxProgress, input.maxProgress),
      updatedAt: input.now,
    });
  } else {
    await ctx.db.insert("signals", {
      userId: input.userId,
      windowStart,
      articleId: input.articleId,
      saved: input.saved,
      opens: input.opens,
      dwellMs: input.dwellMs,
      maxProgress: input.maxProgress,
      updatedAt: input.now,
    });
  }

  if (activity?.idle) {
    const since = Math.max(
      activity.researchFrom,
      input.now - RESEARCH_LOOKBACK_MS,
    );
    const recentSignals = await ctx.db
      .query("signals")
      .withIndex("by_user_and_windowStart_and_article", (q) =>
        q.eq("userId", input.userId).gte("windowStart", since),
      )
      .order("desc")
      .take(IDLE_SIGNAL_CHECK_LIMIT);
    const qualifiedSignals = rankSignals(recentSignals);
    await ctx.db.patch("activity", activity._id, {
      idle: false,
      windowStart,
      researchDueAt:
        qualifiedSignals.length >= MIN_SUPPORT
          ? input.now
          : input.now + RESEARCH_INTERVAL_MS,
    });
  }
}

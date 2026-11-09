import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import {
  DUE_BATCH,
  MAX_SOURCES,
  nextRunAtForSave,
  normalizeSources,
  normalizeTopics,
  type SourceLink,
} from "../shared/settings";

const cadence = v.union(
  v.literal("daily"),
  v.literal("every_3_days"),
  v.literal("weekly"),
);

const sourceLink = v.object({
  url: v.string(),
  host: v.string(),
});

const settingsSnapshot = v.object({
  topics: v.array(v.string()),
  cadence,
  enabled: v.boolean(),
  nextRunAt: v.union(v.number(), v.null()),
  sources: v.array(sourceLink),
});

const emptySettings = {
  topics: [] as string[],
  cadence: "daily" as const,
  enabled: false,
  nextRunAt: null,
  sources: [] as SourceLink[],
};

type ReadCtx = QueryCtx | MutationCtx;

function toLink(source: Doc<"sources">): SourceLink {
  return { url: source.url, host: source.host };
}

async function loadSources(ctx: ReadCtx, userId: string) {
  return await ctx.db
    .query("sources")
    .withIndex("by_user_and_position", (q) => q.eq("userId", userId))
    .take(MAX_SOURCES + 8);
}

export const get = query({
  args: {},
  returns: settingsSnapshot,
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const preferences = await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const sources = await loadSources(ctx, userId);
    if (!preferences) {
      return { ...emptySettings, sources: sources.map(toLink) };
    }
    return {
      topics: preferences.topics,
      cadence: preferences.cadence,
      enabled: preferences.enabled,
      nextRunAt: preferences.nextRunAt,
      sources: sources.map(toLink),
    };
  },
});

export const save = mutation({
  args: {
    topics: v.array(v.string()),
    cadence,
    enabled: v.boolean(),
    urls: v.array(v.string()),
  },
  returns: settingsSnapshot,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const topics = normalizeTopics(args.topics);
    if (!topics.ok) {
      throw new ConvexError(topics.error);
    }
    const sources = normalizeSources(args.urls);
    if (!sources.ok) {
      throw new ConvexError(sources.error);
    }

    const existing = await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const nextRunAt = nextRunAtForSave(
      existing,
      { enabled: args.enabled, cadence: args.cadence },
      Date.now(),
    );
    const preferences = {
      topics: topics.topics,
      cadence: args.cadence,
      enabled: args.enabled,
      nextRunAt,
    };
    if (existing) {
      await ctx.db.patch("preferences", existing._id, preferences);
    } else {
      await ctx.db.insert("preferences", { userId, ...preferences });
    }

    await replaceSources(ctx, userId, sources.sources);
    return {
      ...preferences,
      sources: (await loadSources(ctx, userId)).map(toLink),
    };
  },
});

const dueUser = v.object({
  userId: v.string(),
  topics: v.array(v.string()),
  cadence,
  nextRunAt: v.number(),
  sources: v.array(sourceLink),
});

export const due = internalQuery({
  args: { now: v.number() },
  returns: v.array(dueUser),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("preferences")
      .withIndex("by_enabled_and_nextRunAt", (q) =>
        q.eq("enabled", true).gte("nextRunAt", 0).lte("nextRunAt", args.now),
      )
      .take(DUE_BATCH);

    const dueUsers = [];
    for (const row of rows) {
      if (row.nextRunAt === null) {
        continue;
      }
      const sources = await loadSources(ctx, row.userId);
      dueUsers.push({
        userId: row.userId,
        topics: row.topics,
        cadence: row.cadence,
        nextRunAt: row.nextRunAt,
        sources: sources.map(toLink),
      });
    }
    return dueUsers;
  },
});

export const advanceNextRun = internalMutation({
  args: {
    userId: v.string(),
    expectedNextRunAt: v.number(),
    nextRunAt: v.number(),
  },
  returns: v.object({ updated: v.boolean() }),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!row || row.nextRunAt !== args.expectedNextRunAt) {
      return { updated: false };
    }
    await ctx.db.patch("preferences", row._id, { nextRunAt: args.nextRunAt });
    return { updated: true };
  },
});

async function replaceSources(
  ctx: MutationCtx,
  userId: string,
  sources: SourceLink[],
) {
  const existing = await loadSources(ctx, userId);
  const byUrl = new Map<string, Doc<"sources">>();
  const duplicateIds = new Set<Id<"sources">>();
  for (const row of existing) {
    if (byUrl.has(row.url)) {
      duplicateIds.add(row._id);
    } else {
      byUrl.set(row.url, row);
    }
  }

  const keep = new Set<string>();
  for (const [position, source] of sources.entries()) {
    keep.add(source.url);
    const row = byUrl.get(source.url);
    if (row) {
      if (row.position !== position || row.host !== source.host) {
        await ctx.db.patch("sources", row._id, {
          position,
          host: source.host,
        });
      }
    } else {
      await ctx.db.insert("sources", {
        userId,
        url: source.url,
        host: source.host,
        position,
      });
    }
  }

  for (const row of existing) {
    if (!keep.has(row.url) || duplicateIds.has(row._id)) {
      await ctx.db.delete("sources", row._id);
    }
  }
}

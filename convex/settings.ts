import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import {
  COLLECT_INTERVAL_MS,
  COLLECT_RETRY_MS,
  MAX_SOURCES,
  nextRunAtForSave,
  normalizeSources,
  normalizeTopics,
  type SourceLink,
} from "../shared/settings";

const sourceLink = v.object({
  url: v.string(),
  host: v.string(),
});

const settingsSnapshot = v.object({
  topics: v.array(v.string()),
  enabled: v.boolean(),
  nextRunAt: v.union(v.number(), v.null()),
  sources: v.array(sourceLink),
});

const emptySettings = {
  topics: [] as string[],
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

async function loadPreferences(ctx: ReadCtx, userId: string) {
  return await ctx.db
    .query("preferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

async function readSettings(ctx: ReadCtx, userId: string) {
  const preferences = await loadPreferences(ctx, userId);
  const sources = await loadSources(ctx, userId);
  if (!preferences) {
    return { ...emptySettings, sources: sources.map(toLink) };
  }
  return {
    topics: preferences.topics,
    enabled: preferences.enabled,
    nextRunAt: preferences.nextRunAt,
    sources: sources.map(toLink),
  };
}

const saveArgs = {
  topics: v.array(v.string()),
  enabled: v.boolean(),
  urls: v.array(v.string()),
};

type SaveArgs = {
  topics: string[];
  enabled: boolean;
  urls: string[];
};

async function writeSettings(ctx: MutationCtx, userId: string, args: SaveArgs) {
  const topics = normalizeTopics(args.topics);
  if (!topics.ok) {
    throw new ConvexError(topics.error);
  }
  const sources = normalizeSources(args.urls);
  if (!sources.ok) {
    throw new ConvexError(sources.error);
  }

  const existing = await loadPreferences(ctx, userId);
  const nextRunAt = nextRunAtForSave(
    existing,
    { enabled: args.enabled },
    Date.now(),
  );
  const preferences = {
    topics: topics.topics,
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
}

export const get = query({
  args: {},
  returns: settingsSnapshot,
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await readSettings(ctx, userId);
  },
});

export const save = mutation({
  args: saveArgs,
  returns: settingsSnapshot,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await writeSettings(ctx, userId, args);
  },
});

export const exists = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return (await loadPreferences(ctx, userId)) !== null;
  },
});

export const create = mutation({
  args: saveArgs,
  returns: settingsSnapshot,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (await loadPreferences(ctx, userId)) {
      throw new ConvexError("Preferences already exist.");
    }
    return await writeSettings(ctx, userId, args);
  },
});

export const update = mutation({
  args: saveArgs,
  returns: settingsSnapshot,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (!(await loadPreferences(ctx, userId))) {
      throw new ConvexError("Preferences not found.");
    }
    return await writeSettings(ctx, userId, args);
  },
});

export const remove = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const preferences = await loadPreferences(ctx, userId);
    if (preferences) {
      await ctx.db.delete("preferences", preferences._id);
    }
    const sources = await loadSources(ctx, userId);
    for (const row of sources) {
      await ctx.db.delete("sources", row._id);
    }
    return null;
  },
});

export const saveForUser = internalMutation({
  args: { userId: v.string(), ...saveArgs },
  returns: settingsSnapshot,
  handler: async (ctx, args) => {
    return await writeSettings(ctx, args.userId, args);
  },
});

async function claimWindow(ctx: MutationCtx, userId: string) {
  const preferences = await loadPreferences(ctx, userId);
  const now = Date.now();
  if (!preferences?.enabled) {
    return { scheduled: false, nextRunAt: preferences?.nextRunAt ?? null };
  }
  if (preferences.nextRunAt !== null && preferences.nextRunAt > now) {
    return { scheduled: false, nextRunAt: preferences.nextRunAt };
  }
  const sources = await loadSources(ctx, userId);
  if (preferences.topics.length === 0 || sources.length === 0) {
    return { scheduled: false, nextRunAt: preferences.nextRunAt };
  }
  const nextRunAt = now + COLLECT_INTERVAL_MS;
  await ctx.db.patch("preferences", preferences._id, { nextRunAt });
  return { scheduled: true, nextRunAt };
}

export const claimCollect = mutation({
  args: {},
  returns: v.object({ scheduled: v.boolean() }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const claim = await claimWindow(ctx, userId);
    return { scheduled: claim.scheduled };
  },
});

/** Claim the collect window without running search. The API route calls Exa. */
export const claimSearch = mutation({
  args: {},
  returns: v.object({
    scheduled: v.boolean(),
    nextRunAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    return await claimWindow(ctx, userId);
  },
});

export const noteSearchFailure = mutation({
  args: { expectedNextRunAt: v.number() },
  returns: v.object({ updated: v.boolean() }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const row = await loadPreferences(ctx, userId);
    if (!row || row.nextRunAt !== args.expectedNextRunAt) {
      return { updated: false };
    }
    await ctx.db.patch("preferences", row._id, {
      nextRunAt: Date.now() + COLLECT_RETRY_MS,
    });
    return { updated: true };
  },
});

const collectTarget = v.object({
  userId: v.string(),
  topics: v.array(v.string()),
  sources: v.array(sourceLink),
});

export const forCollect = internalQuery({
  args: {
    userId: v.string(),
    expectedNextRunAt: v.number(),
  },
  returns: v.union(v.null(), collectTarget),
  handler: async (ctx, args) => {
    const preferences = await loadPreferences(ctx, args.userId);
    if (
      !preferences?.enabled ||
      preferences.nextRunAt !== args.expectedNextRunAt ||
      preferences.topics.length === 0
    ) {
      return null;
    }
    const sources = await loadSources(ctx, args.userId);
    if (sources.length === 0) {
      return null;
    }
    return {
      userId: args.userId,
      topics: preferences.topics,
      sources: sources.map(toLink),
    };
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
    const row = await loadPreferences(ctx, args.userId);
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

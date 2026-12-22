import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { loadActiveLearnedForUser } from "./learning";
import { requireUserId } from "./lib/auth";
import {
  COLLECT_INTERVAL_MS,
  COLLECT_RETRY_MS,
  MAX_SOURCES,
  nextRunAtForSave,
  normalizeSources,
  normalizeSourceUrl,
  normalizeTopics,
  type SourceLink,
} from "../shared/settings";

const sourceKind = v.union(
  v.literal("feed"),
  v.literal("publication"),
  v.literal("aggregator"),
);

type SourceKind = "feed" | "publication" | "aggregator";

const sourceLink = v.object({
  url: v.string(),
  host: v.string(),
  kind: v.optional(sourceKind),
  feedUrl: v.optional(v.string()),
  lastFetchedAt: v.optional(v.number()),
  lastError: v.optional(v.string()),
  itemCount: v.optional(v.number()),
  learned: v.optional(v.boolean()),
});

type SourceLinkSnapshot = {
  url: string;
  host: string;
  kind?: SourceKind;
  feedUrl?: string;
  lastFetchedAt?: number;
  lastError?: string;
  itemCount?: number;
  learned?: boolean;
};

const settingsSnapshot = v.object({
  topics: v.array(v.string()),
  enabled: v.boolean(),
  briefsEnabled: v.boolean(),
  autoLearnEnabled: v.boolean(),
  nextRunAt: v.union(v.number(), v.null()),
  sources: v.array(sourceLink),
});

const emptySettings = {
  topics: [] as string[],
  enabled: false,
  briefsEnabled: false,
  autoLearnEnabled: true,
  nextRunAt: null,
  sources: [] as SourceLinkSnapshot[],
};

type ReadCtx = QueryCtx | MutationCtx;

function toLink(source: Doc<"sources">): SourceLinkSnapshot {
  return {
    url: source.url,
    host: source.host,
    ...(source.kind !== undefined ? { kind: source.kind } : {}),
    ...(source.feedUrl !== undefined ? { feedUrl: source.feedUrl } : {}),
    ...(source.lastFetchedAt !== undefined
      ? { lastFetchedAt: source.lastFetchedAt }
      : {}),
    ...(source.lastError !== undefined ? { lastError: source.lastError } : {}),
    ...(source.itemCount !== undefined ? { itemCount: source.itemCount } : {}),
  };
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
    briefsEnabled: preferences.briefsEnabled ?? preferences.enabled,
    autoLearnEnabled: preferences.autoLearnEnabled ?? true,
    nextRunAt: preferences.nextRunAt,
    sources: sources.map(toLink),
  };
}

const saveArgs = {
  topics: v.array(v.string()),
  enabled: v.boolean(),
  briefsEnabled: v.optional(v.boolean()),
  autoLearnEnabled: v.optional(v.boolean()),
  urls: v.array(v.string()),
};

type SaveArgs = {
  topics: string[];
  enabled: boolean;
  briefsEnabled?: boolean;
  autoLearnEnabled?: boolean;
  urls: string[];
};

function sameStringList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

async function writeSettings(ctx: MutationCtx, userId: string, args: SaveArgs) {
  const topics = normalizeTopics(args.topics);
  if (!topics.ok) {
    throw new ConvexError(topics.error);
  }
  const sources = normalizeSources(args.urls);
  if (!sources.ok) {
    throw new ConvexError(sources.error);
  }

  const now = Date.now();
  const [existing, existingSources] = await Promise.all([
    loadPreferences(ctx, userId),
    loadSources(ctx, userId),
  ]);
  const topicsChanged =
    !existing || !sameStringList(existing.topics, topics.topics);
  const sourcesChanged = !sameStringList(
    existingSources.map((source) => source.url),
    sources.sources.map((source) => source.url),
  );
  const nextRunAt =
    args.enabled && existing?.enabled && (topicsChanged || sourcesChanged)
      ? now
      : nextRunAtForSave(existing, { enabled: args.enabled }, now);
  const storedBriefsEnabled =
    args.briefsEnabled !== undefined
      ? args.briefsEnabled
      : existing?.briefsEnabled;
  const storedAutoLearnEnabled =
    args.autoLearnEnabled !== undefined
      ? args.autoLearnEnabled
      : existing?.autoLearnEnabled;
  const preferences = {
    topics: topics.topics,
    enabled: args.enabled,
    nextRunAt,
    ...(storedBriefsEnabled !== undefined
      ? { briefsEnabled: storedBriefsEnabled }
      : {}),
    ...(storedAutoLearnEnabled !== undefined
      ? { autoLearnEnabled: storedAutoLearnEnabled }
      : {}),
  };
  if (existing) {
    await ctx.db.patch("preferences", existing._id, preferences);
  } else {
    await ctx.db.insert("preferences", { userId, ...preferences });
  }

  await replaceSources(ctx, userId, sources.sources);
  return {
    topics: topics.topics,
    enabled: args.enabled,
    briefsEnabled: storedBriefsEnabled ?? args.enabled,
    autoLearnEnabled: storedAutoLearnEnabled ?? true,
    nextRunAt,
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

function mergeEffectiveDiscovery(args: {
  manualTopics: string[];
  manualSources: SourceLinkSnapshot[];
  learnedTopics: string[];
  learnedSources: SourceLink[];
  adjacentTopics?: Array<{ label: string; rationale?: string }>;
  mutedTopics: string[];
  mutedSourceHosts: string[];
}) {
  const seenTopics = new Set<string>();
  const topics: string[] = [];
  for (const topic of [...args.manualTopics, ...args.learnedTopics]) {
    const key = topic.trim().toLowerCase();
    if (!key || seenTopics.has(key)) {
      continue;
    }
    seenTopics.add(key);
    topics.push(topic);
  }

  const mutedHosts = new Set(
    args.mutedSourceHosts.map((host) => host.toLowerCase()),
  );
  const seenUrls = new Set<string>();
  const seenHosts = new Set<string>();
  const sources: SourceLinkSnapshot[] = [];
  for (const source of args.manualSources) {
    seenUrls.add(source.url);
    seenHosts.add(source.host.toLowerCase());
    sources.push(source);
  }
  for (const source of args.learnedSources) {
    const host = source.host.toLowerCase();
    if (seenUrls.has(source.url) || seenHosts.has(host) || mutedHosts.has(host)) {
      continue;
    }
    seenUrls.add(source.url);
    seenHosts.add(host);
    sources.push({ ...source, learned: true });
  }

  const adjacentTopics = (args.adjacentTopics ?? []).filter((entry) => {
    const key = entry.label.trim().toLowerCase();
    return Boolean(key) && !seenTopics.has(key);
  });

  return {
    topics,
    adjacentTopics,
    mutedTopics: args.mutedTopics,
    sources,
  };
}

async function claimWindow(ctx: MutationCtx, userId: string) {
  const preferences = await loadPreferences(ctx, userId);
  const now = Date.now();
  if (!preferences?.enabled) {
    return { scheduled: false, nextRunAt: preferences?.nextRunAt ?? null };
  }
  if (preferences.nextRunAt !== null && preferences.nextRunAt > now) {
    return { scheduled: false, nextRunAt: preferences.nextRunAt };
  }
  const [sources, learned] = await Promise.all([
    loadSources(ctx, userId),
    loadActiveLearnedForUser(ctx, userId),
  ]);
  const effective = mergeEffectiveDiscovery({
    manualTopics: preferences.topics,
    manualSources: sources.map(toLink),
    learnedTopics: learned.topics,
    learnedSources: learned.sources,
    mutedTopics: learned.mutedTopics,
    mutedSourceHosts: learned.mutedSourceHosts,
  });
  if (effective.topics.length === 0 || effective.sources.length === 0) {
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
    if (claim.scheduled && claim.nextRunAt !== null) {
      await ctx.scheduler.runAfter(0, internal.collect.runForUser, {
        userId,
        expectedNextRunAt: claim.nextRunAt,
      });
    }
    return { scheduled: claim.scheduled };
  },
});

const sourceStatusUpdate = v.object({
  url: v.string(),
  kind: v.optional(sourceKind),
  feedUrl: v.optional(v.union(v.string(), v.null())),
  lastFetchedAt: v.number(),
  lastError: v.optional(v.union(v.string(), v.null())),
  itemCount: v.optional(v.number()),
});

type SourceStatusUpdate = {
  url: string;
  kind?: SourceKind;
  feedUrl?: string | null;
  lastFetchedAt: number;
  lastError?: string | null;
  itemCount?: number;
};

async function applySourceStatusUpdates(
  ctx: MutationCtx,
  userId: string,
  updates: SourceStatusUpdate[],
): Promise<{ updated: number }> {
  if (updates.length > MAX_SOURCES) {
    throw new ConvexError(`Update at most ${MAX_SOURCES} sources at a time.`);
  }
  let updated = 0;
  for (const update of updates) {
    const normalized = normalizeSourceUrl(update.url);
    if (!normalized.ok) {
      continue;
    }
    const row = await ctx.db
      .query("sources")
      .withIndex("by_user_and_url", (q) =>
        q.eq("userId", userId).eq("url", normalized.source.url),
      )
      .unique();
    if (!row) {
      continue;
    }
    const patch: {
      kind?: SourceKind;
      feedUrl?: string | undefined;
      lastFetchedAt: number;
      lastError: string | undefined;
      itemCount?: number;
    } = {
      lastFetchedAt: update.lastFetchedAt,
      lastError: update.lastError ? update.lastError.slice(0, 300) : undefined,
    };
    if (update.kind !== undefined) {
      patch.kind = update.kind;
    }
    if (update.feedUrl === null) {
      patch.feedUrl = undefined;
    } else if (update.feedUrl !== undefined) {
      const normalizedFeed = normalizeSourceUrl(update.feedUrl);
      if (!normalizedFeed.ok) {
        throw new ConvexError(normalizedFeed.error);
      }
      patch.feedUrl = normalizedFeed.source.url;
    }
    if (update.itemCount !== undefined) {
      patch.itemCount = update.itemCount;
    }
    await ctx.db.patch("sources", row._id, patch);
    updated += 1;
  }
  return { updated };
}

export const recordSourceStatus = mutation({
  args: { updates: v.array(sourceStatusUpdate) },
  returns: v.object({ updated: v.number() }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await applySourceStatusUpdates(ctx, userId, args.updates);
  },
});

export const recordSourceStatusForUser = internalMutation({
  args: {
    userId: v.string(),
    updates: v.array(sourceStatusUpdate),
  },
  returns: v.object({ updated: v.number() }),
  handler: async (ctx, args) => {
    return await applySourceStatusUpdates(ctx, args.userId, args.updates);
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

const adjacentTopicItem = v.object({
  label: v.string(),
  rationale: v.optional(v.string()),
});

const collectTarget = v.object({
  userId: v.string(),
  topics: v.array(v.string()),
  adjacentTopics: v.array(adjacentTopicItem),
  mutedTopics: v.array(v.string()),
  sources: v.array(sourceLink),
});

export const discoveryConfig = query({
  args: {},
  returns: v.object({
    topics: v.array(v.string()),
    adjacentTopics: v.array(adjacentTopicItem),
    mutedTopics: v.array(v.string()),
    sources: v.array(sourceLink),
  }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [preferences, sources, learned] = await Promise.all([
      loadPreferences(ctx, userId),
      loadSources(ctx, userId),
      loadActiveLearnedForUser(ctx, userId),
    ]);
    return mergeEffectiveDiscovery({
      manualTopics: preferences?.topics ?? [],
      manualSources: sources.map(toLink),
      learnedTopics: learned.topics,
      learnedSources: learned.sources,
      adjacentTopics: learned.adjacentTopics,
      mutedTopics: learned.mutedTopics,
      mutedSourceHosts: learned.mutedSourceHosts,
    });
  },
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
      preferences.nextRunAt !== args.expectedNextRunAt
    ) {
      return null;
    }
    const [sources, learned] = await Promise.all([
      loadSources(ctx, args.userId),
      loadActiveLearnedForUser(ctx, args.userId),
    ]);
    const effective = mergeEffectiveDiscovery({
      manualTopics: preferences.topics,
      manualSources: sources.map(toLink),
      learnedTopics: learned.topics,
      learnedSources: learned.sources,
      adjacentTopics: learned.adjacentTopics,
      mutedTopics: learned.mutedTopics,
      mutedSourceHosts: learned.mutedSourceHosts,
    });
    if (effective.topics.length === 0 || effective.sources.length === 0) {
      return null;
    }
    return {
      userId: args.userId,
      topics: effective.topics,
      adjacentTopics: effective.adjacentTopics,
      mutedTopics: effective.mutedTopics,
      sources: effective.sources,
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

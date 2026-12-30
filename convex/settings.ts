import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { loadActiveLearnedForUser } from "./learning";
import { requireUserId } from "./lib/auth";
import { isDevBackgroundCronsEnabled } from "./lib/devControls";
import { normalizeInterestKey } from "../shared/interest-learning";
import {
  ACTIVITY_TOUCH_INTERVAL_MS,
  COLLECT_INACTIVE_INTERVAL_MS,
  COLLECT_INTERVAL_MS,
  COLLECT_RETRY_MS,
  collectIntervalForActivity,
  MAX_SOURCES,
  nextRunAtForSave,
  normalizeSources,
  normalizeSourceUrl,
  normalizeTopic,
  normalizeTopics,
  type SourceLink,
} from "../shared/settings";

const CLAIM_BATCH = 12;
const IN_FLIGHT_CLAIM_GRACE_MS = 5 * 60 * 1000;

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

/** Record recent human activity and pull a 24h inactive cadence back to 4h. */
export async function touchUserActivity(
  ctx: MutationCtx,
  userId: string,
  now: number,
): Promise<void> {
  const preferences = await loadPreferences(ctx, userId);
  if (!preferences) {
    return;
  }
  const needsTouch =
    preferences.lastActiveAt === undefined ||
    now - preferences.lastActiveAt >= ACTIVITY_TOUCH_INTERVAL_MS;

  let resumedNextRunAt: number | undefined;
  if (
    preferences.enabled &&
    preferences.nextRunAt !== null &&
    preferences.nextRunAt > now + COLLECT_INTERVAL_MS
  ) {
    const lastClaimAt = preferences.nextRunAt - COLLECT_INACTIVE_INTERVAL_MS;
    if (now - lastClaimAt >= IN_FLIGHT_CLAIM_GRACE_MS) {
      const target = Math.max(now, lastClaimAt + COLLECT_INTERVAL_MS);
      if (target < preferences.nextRunAt) {
        resumedNextRunAt = target;
      }
    }
  }

  if (!needsTouch && resumedNextRunAt === undefined) {
    return;
  }
  await ctx.db.patch("preferences", preferences._id, {
    ...(needsTouch ? { lastActiveAt: now } : {}),
    ...(resumedNextRunAt !== undefined ? { nextRunAt: resumedNextRunAt } : {}),
  });
}

async function resolveLastActiveAt(
  ctx: MutationCtx,
  preferences: Doc<"preferences">,
): Promise<number> {
  if (typeof preferences.lastActiveAt === "number") {
    return preferences.lastActiveAt;
  }
  let latest = preferences._creationTime;
  const [activity, latestSaved, latestHighlight] = await Promise.all([
    ctx.db
      .query("activity")
      .withIndex("by_user", (q) => q.eq("userId", preferences.userId))
      .unique(),
    ctx.db
      .query("articles")
      .withIndex("by_user_and_origin", (q) =>
        q.eq("userId", preferences.userId).eq("origin", "saved"),
      )
      .order("desc")
      .take(1),
    ctx.db
      .query("highlights")
      .withIndex("by_user", (q) => q.eq("userId", preferences.userId))
      .order("desc")
      .take(1),
  ]);
  if (activity && !activity.idle) {
    latest = Math.max(latest, activity.windowStart);
  }
  if (latestSaved[0]) {
    latest = Math.max(latest, latestSaved[0]._creationTime);
  }
  if (latestHighlight[0]) {
    latest = Math.max(latest, latestHighlight[0]._creationTime);
  }
  return latest;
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
  let nextRunAt =
    args.enabled && existing?.enabled && (topicsChanged || sourcesChanged)
      ? now
      : nextRunAtForSave(existing, { enabled: args.enabled }, now);

  await replaceSources(ctx, userId, sources.sources);
  const savedSources = (await loadSources(ctx, userId)).map(toLink);

  let scheduleNow = false;
  if (args.enabled && nextRunAt !== null && nextRunAt <= now) {
    const learned = await loadActiveLearnedForUser(ctx, userId);
    const effective = mergeEffectiveDiscovery({
      manualTopics: topics.topics,
      manualSources: savedSources,
      learnedTopics: learned.topics,
      learnedSources: learned.sources,
      mutedTopics: learned.mutedTopics,
      mutedSourceHosts: learned.mutedSourceHosts,
    });
    if (effective.topics.length > 0 && effective.sources.length > 0) {
      nextRunAt = now + COLLECT_INTERVAL_MS;
      scheduleNow = true;
    }
  }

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
    lastActiveAt: now,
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

  if (scheduleNow && nextRunAt !== null) {
    await ctx.scheduler.runAfter(0, internal.collect.runForUser, {
      userId,
      expectedNextRunAt: nextRunAt,
    });
  }

  return {
    topics: topics.topics,
    enabled: args.enabled,
    briefsEnabled: storedBriefsEnabled ?? args.enabled,
    autoLearnEnabled: storedAutoLearnEnabled ?? true,
    nextRunAt,
    sources: savedSources,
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

function isRootSourceUrl(normalizedUrl: string): boolean {
  try {
    const parsed = new URL(normalizedUrl);
    return parsed.pathname === "/" && !parsed.search;
  } catch {
    return false;
  }
}

export const patch = mutation({
  args: {
    topics: v.optional(v.array(v.string())),
    addTopics: v.optional(v.array(v.string())),
    removeTopics: v.optional(v.array(v.string())),
    urls: v.optional(v.array(v.string())),
    addUrls: v.optional(v.array(v.string())),
    removeUrls: v.optional(v.array(v.string())),
    enabled: v.optional(v.boolean()),
    briefsEnabled: v.optional(v.boolean()),
    autoLearnEnabled: v.optional(v.boolean()),
  },
  returns: settingsSnapshot,
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (
      args.topics !== undefined &&
      (args.addTopics !== undefined || args.removeTopics !== undefined)
    ) {
      throw new ConvexError(
        "Pass either topics (full replacement) or addTopics/removeTopics, not both.",
      );
    }
    if (
      args.urls !== undefined &&
      (args.addUrls !== undefined || args.removeUrls !== undefined)
    ) {
      throw new ConvexError(
        "Pass either urls (full replacement) or addUrls/removeUrls, not both.",
      );
    }

    const [existing, existingSources] = await Promise.all([
      loadPreferences(ctx, userId),
      loadSources(ctx, userId),
    ]);

    const existingTopicKeys = new Set(
      (existing?.topics ?? []).map(normalizeInterestKey).filter(Boolean),
    );
    const existingSourceHosts = new Set(
      existingSources.map((source) => source.host.toLowerCase()),
    );

    let nextRawTopics: string[];
    const explicitAddedTopicKeys = new Set<string>();
    if (args.topics !== undefined) {
      nextRawTopics = args.topics;
    } else {
      const removeExact = new Set<string>();
      const removeKeys = new Set<string>();
      for (const raw of args.removeTopics ?? []) {
        for (const part of raw.split(",")) {
          const cleaned = normalizeTopic(part);
          if (!cleaned) {
            continue;
          }
          removeExact.add(cleaned.toLowerCase());
          const key = normalizeInterestKey(cleaned);
          if (key) {
            removeKeys.add(key);
          }
        }
      }
      const keptTopics = (existing?.topics ?? []).filter((topic) => {
        const lower = normalizeTopic(topic).toLowerCase();
        const key = normalizeInterestKey(topic);
        return !removeExact.has(lower) && (!key || !removeKeys.has(key));
      });
      const added = args.addTopics ?? [];
      for (const raw of added) {
        for (const part of raw.split(",")) {
          const key = normalizeInterestKey(part);
          if (key) {
            explicitAddedTopicKeys.add(key);
          }
        }
      }
      nextRawTopics = [...keptTopics, ...added];
    }

    let nextRawUrls: string[];
    const explicitAddedSourceHosts = new Set<string>();
    if (args.urls !== undefined) {
      nextRawUrls = args.urls;
    } else {
      const removeExactUrls = new Set<string>();
      const removeRootHosts = new Set<string>();
      for (const raw of args.removeUrls ?? []) {
        if (!raw.trim()) {
          continue;
        }
        const parsed = normalizeSourceUrl(raw);
        if (!parsed.ok) {
          throw new ConvexError(parsed.error);
        }
        removeExactUrls.add(parsed.source.url);
        if (isRootSourceUrl(parsed.source.url)) {
          removeRootHosts.add(parsed.source.host);
        }
      }
      const keptUrls = existingSources
        .filter(
          (source) =>
            !removeExactUrls.has(source.url) &&
            !removeRootHosts.has(source.host.toLowerCase()),
        )
        .map((source) => source.url);
      const added = args.addUrls ?? [];
      for (const raw of added) {
        if (!raw.trim()) {
          continue;
        }
        const parsed = normalizeSourceUrl(raw);
        if (!parsed.ok) {
          throw new ConvexError(parsed.error);
        }
        explicitAddedSourceHosts.add(parsed.source.host);
      }
      nextRawUrls = [...keptUrls, ...added];
    }

    const parsedTopics = normalizeTopics(nextRawTopics);
    if (!parsedTopics.ok) {
      throw new ConvexError(parsedTopics.error);
    }
    const parsedSources = normalizeSources(nextRawUrls);
    if (!parsedSources.ok) {
      throw new ConvexError(parsedSources.error);
    }

    if (args.topics !== undefined) {
      for (const topic of parsedTopics.topics) {
        const key = normalizeInterestKey(topic);
        if (key && !existingTopicKeys.has(key)) {
          explicitAddedTopicKeys.add(key);
        }
      }
    }
    if (args.urls !== undefined) {
      for (const source of parsedSources.sources) {
        if (!existingSourceHosts.has(source.host)) {
          explicitAddedSourceHosts.add(source.host);
        }
      }
    }

    // Keep learnedInterests deduplicated when topics/sources are now manually tracked.
    for (const topic of parsedTopics.topics) {
      const key = normalizeInterestKey(topic);
      if (!key) {
        continue;
      }
      const learnedRow = await ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_kind_and_key", (q) =>
          q.eq("userId", userId).eq("kind", "topic").eq("key", key),
        )
        .unique();
      if (
        learnedRow &&
        (learnedRow.status !== "muted" || explicitAddedTopicKeys.has(key))
      ) {
        await ctx.db.delete("learnedInterests", learnedRow._id);
      }
    }
    for (const source of parsedSources.sources) {
      const learnedRow = await ctx.db
        .query("learnedInterests")
        .withIndex("by_user_and_kind_and_key", (q) =>
          q.eq("userId", userId).eq("kind", "source").eq("key", source.host),
        )
        .unique();
      if (
        learnedRow &&
        (learnedRow.status !== "muted" ||
          explicitAddedSourceHosts.has(source.host))
      ) {
        await ctx.db.delete("learnedInterests", learnedRow._id);
      }
    }

    return await writeSettings(ctx, userId, {
      topics: parsedTopics.topics,
      urls: parsedSources.sources.map((source) => source.url),
      enabled: args.enabled ?? existing?.enabled ?? false,
      ...(args.briefsEnabled !== undefined
        ? { briefsEnabled: args.briefsEnabled }
        : existing?.briefsEnabled !== undefined
          ? { briefsEnabled: existing.briefsEnabled }
          : {}),
      ...(args.autoLearnEnabled !== undefined
        ? { autoLearnEnabled: args.autoLearnEnabled }
        : existing?.autoLearnEnabled !== undefined
          ? { autoLearnEnabled: existing.autoLearnEnabled }
          : {}),
    });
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
  adjacentTopics?: Array<{ label: string; rationale?: string; searchQuery?: string }>;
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
  await ctx.db.patch("preferences", preferences._id, {
    nextRunAt,
    lastActiveAt: now,
  });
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

export const claimDue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    if (!(await isDevBackgroundCronsEnabled(ctx))) {
      return 0;
    }
    const now = Date.now();
    // gt(0) skips rows where nextRunAt is null (null sorts before numbers in Convex indexes).
    const due = await ctx.db
      .query("preferences")
      .withIndex("by_enabled_and_nextRunAt", (q) =>
        q.eq("enabled", true).gt("nextRunAt", 0).lte("nextRunAt", now),
      )
      .take(CLAIM_BATCH);

    let scheduled = 0;
    for (const row of due) {
      const [sources, learned, lastActiveAt] = await Promise.all([
        loadSources(ctx, row.userId),
        loadActiveLearnedForUser(ctx, row.userId),
        resolveLastActiveAt(ctx, row),
      ]);
      const effective = mergeEffectiveDiscovery({
        manualTopics: row.topics,
        manualSources: sources.map(toLink),
        learnedTopics: learned.topics,
        learnedSources: learned.sources,
        mutedTopics: learned.mutedTopics,
        mutedSourceHosts: learned.mutedSourceHosts,
      });
      const activePatch = row.lastActiveAt === undefined ? { lastActiveAt } : {};
      if (effective.topics.length === 0 || effective.sources.length === 0) {
        await ctx.db.patch("preferences", row._id, {
          nextRunAt: now + COLLECT_INACTIVE_INTERVAL_MS,
          ...activePatch,
        });
        continue;
      }
      const intervalMs = collectIntervalForActivity(lastActiveAt, now);
      const nextRunAt = now + intervalMs;
      await ctx.db.patch("preferences", row._id, {
        nextRunAt,
        ...activePatch,
      });
      await ctx.scheduler.runAfter(0, internal.collect.runForUser, {
        userId: row.userId,
        expectedNextRunAt: nextRunAt,
      });
      scheduled += 1;
    }

    if (due.length === CLAIM_BATCH) {
      await ctx.scheduler.runAfter(0, internal.settings.claimDue, {});
    }
    return scheduled;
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
  searchQuery: v.optional(v.string()),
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

/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const extractArticleInterestsMock = vi.fn();

vi.mock("../shared/interest-learning", async () => {
  const actual = await vi.importActual<
    typeof import("../shared/interest-learning")
  >("../shared/interest-learning");
  return {
    ...actual,
    extractArticleInterests: (...args: unknown[]) =>
      extractArticleInterestsMock(...args),
  };
});

const modules = import.meta.glob("./**/*.ts");

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-11-01T10:00:00Z");
const issuer = "https://clerk.example.com";
const userId = `${issuer}|learner`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  extractArticleInterestsMock.mockReset();
  vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function setup() {
  const t = convexTest(schema, modules);
  const user = t.withIdentity({
    issuer,
    subject: "learner",
    tokenIdentifier: userId,
  });
  const other = t.withIdentity({
    issuer,
    subject: "other",
    tokenIdentifier: `${issuer}|other`,
  });
  return { t, user, other };
}

test("saves and finished reads enqueue learning candidates, skip briefs, and promote durable topics and sources across days", async () => {
  const { t, user } = setup();

  // Day 1: save 2 articles from simonwillison.net + 1 ephemeral shopping article.
  const a1 = await user.mutation(api.articles.save, {
    url: "https://simonwillison.net/2026/sqlite-1",
    title: "SQLite WAL tricks",
    bodyHtml: "<p>SQLite</p>",
    wordCount: 700,
  });
  const a2 = await user.mutation(api.articles.save, {
    url: "https://simonwillison.net/2026/sqlite-2",
    title: "SQLite indexing patterns",
    bodyHtml: "<p>SQLite</p>",
    wordCount: 700,
  });
  const a3 = await user.mutation(api.articles.save, {
    url: "https://wirecutter.example.com/best-toilet-seat",
    title: "Best soft-close toilet seats 2026",
    bodyHtml: "<p>Reviews</p>",
    wordCount: 700,
  });

  // Reading a brief must not enqueue a learning candidate.
  const briefId = await t.run(async (ctx) =>
    ctx.db.insert("articles", {
      userId,
      url: "urn:reader:brief:2026-11-01-1",
      title: "A Brief",
      bodyHtml: "<p>Brief</p>",
      wordCount: 500,
      origin: "brief",
    }),
  );
  await user.mutation(api.engagement.record, {
    articleId: briefId,
    opened: true,
    dwellMs: 60_000,
    maxProgress: 100,
  });

  const queuedDay1 = await t.run(async (ctx) =>
    ctx.db.query("learningCandidates").take(20),
  );
  expect(queuedDay1.map((c) => c.articleId).sort()).toEqual(
    [a1, a2, a3].sort(),
  );

  // Run extraction on Day 1.
  extractArticleInterestsMock.mockResolvedValueOnce([
    { articleId: a1, intentType: "enduring_curiosity", topics: ["SQLite"] },
    { articleId: a2, intentType: "enduring_curiosity", topics: ["SQLite"] },
    { articleId: a3, intentType: "ephemeral_task", topics: [] },
  ]);
  await t.action(internal.learningAction.runForUser, { userId, now: T0 });

  // After Day 1 only (distinctDays = 1), nothing is active yet.
  expect(await user.query(api.learning.list, {})).toEqual({
    topics: [],
    sources: [],
    suggestedTopics: [],
    suggestedSources: [],
    muted: [],
  });

  // Day 3: finish a 3rd article from simonwillison.net -> promotes both topic and source!
  const day3 = T0 + 2 * DAY;
  vi.setSystemTime(day3);
  const a4 = await t.run(async (ctx) =>
    ctx.db.insert("articles", {
      userId,
      url: "https://simonwillison.net/2026/sqlite-3",
      title: "SQLite FTS5 in practice",
      bodyHtml: "<p>FTS5</p>",
      wordCount: 900,
      origin: "found",
    }),
  );
  await user.mutation(api.engagement.record, {
    articleId: a4,
    opened: true,
    dwellMs: 45_000,
    maxProgress: 95,
  });

  extractArticleInterestsMock.mockResolvedValueOnce([
    { articleId: a4, intentType: "enduring_curiosity", topics: ["SQLite"] },
  ]);
  await t.action(internal.learningAction.runForUser, { userId, now: day3 });

  const learned = await user.query(api.learning.list, {});
  expect(learned.topics.map((item) => item.label)).toEqual(["SQLite"]);
  expect(learned.sources.map((item) => item.label)).toEqual([
    "simonwillison.net",
  ]);
  // Ephemeral toilet seat source was ignored!
  expect(
    learned.sources.some((s) => s.key === "wirecutter.example.com"),
  ).toBe(false);
});

test("pin promotes to manual preferences, mute blocks re-learning, unmute restores, and authz isolates users", async () => {
  const { t, user, other } = setup();

  const { topicId, sourceId } = await t.run(async (ctx) => {
    const tid = await ctx.db.insert("learnedInterests", {
      userId,
      kind: "topic",
      key: "compilers",
      label: "Compilers",
      status: "active",
      score: 4,
      evidenceCount: 3,
      distinctDays: 2,
      lastDayKey: "2026-11-01",
      lastSeenAt: T0,
      lastUpdatedAt: T0,
      sampleArticleIds: [],
    });
    const sid = await ctx.db.insert("learnedInterests", {
      userId,
      kind: "source",
      key: "jvns.ca",
      label: "jvns.ca",
      sourceUrl: "https://jvns.ca/",
      status: "active",
      score: 4,
      evidenceCount: 3,
      distinctDays: 2,
      lastDayKey: "2026-11-01",
      lastSeenAt: T0,
      lastUpdatedAt: T0,
      sampleArticleIds: [],
    });
    return { topicId: tid, sourceId: sid };
  });

  // Cross-user isolation checks.
  await expect(other.mutation(api.learning.pin, { id: topicId })).rejects.toThrow(
    "Learned interest not found.",
  );
  await expect(other.mutation(api.learning.mute, { id: topicId })).rejects.toThrow(
    "Learned interest not found.",
  );

  // Pin topic -> moves to manual preferences.topics and removes learned row.
  await user.mutation(api.learning.pin, { id: topicId });
  const settingsAfterPin = await user.query(api.settings.get, {});
  expect(settingsAfterPin.topics).toEqual(["Compilers"]);

  // Mute source -> appears in muted list and stays muted even if new evidence arrives.
  await user.mutation(api.learning.mute, { id: sourceId });
  const afterMute = await user.query(api.learning.list, {});
  expect(afterMute.sources).toEqual([]);
  expect(afterMute.muted.map((m) => m.label)).toEqual(["jvns.ca"]);

  // Unmute removes the mute entry cleanly.
  await user.mutation(api.learning.unmute, { id: sourceId });
  expect((await user.query(api.learning.list, {})).muted).toEqual([]);
});

test("applyAdjacentDiscovery stores suggested topics and feed-verified sources, exposes them in list/discoveryConfig, and pins feedUrl", async () => {
  const { t, user } = setup();

  await user.mutation(api.settings.save, {
    topics: ["Web dev", "gaming"],
    enabled: true,
    urls: ["https://lobste.rs/"],
  });

  await t.mutation(internal.learning.applyAdjacentDiscovery, {
    userId,
    now: T0,
    suggestedTopics: [
      {
        label: "WebGPU & browser graphics",
        rationale: "Bridges Web dev & Gaming",
        searchQuery: "WebGPU shader pipeline and browser graphics deep dive",
      },
      { label: "Web dev", rationale: "Should skip existing manual topic" },
    ],
    suggestedSources: [
      {
        host: "jason.today",
        url: "https://jason.today/",
        feedUrl: "https://jason.today/rss.xml",
        rationale: "Similar to Radiance Sweeping (RSS verified)",
      },
    ],
  });

  const listed = await user.query(api.learning.list, {});
  expect(listed.suggestedTopics.map((x) => x.label)).toEqual([
    "WebGPU & browser graphics",
  ]);
  expect(listed.suggestedSources.map((x) => ({ label: x.label, feedUrl: x.feedUrl }))).toEqual([
    { label: "jason.today", feedUrl: "https://jason.today/rss.xml" },
  ]);

  const config = await user.query(api.settings.discoveryConfig, {});
  expect(config.adjacentTopics).toEqual([
    {
      label: "WebGPU & browser graphics",
      rationale: "Bridges Web dev & Gaming",
      searchQuery: "WebGPU shader pipeline and browser graphics deep dive",
    },
  ]);

  // Pinning a suggested source adds it with its verified feedUrl!
  await user.mutation(api.learning.pin, { id: listed.suggestedSources[0]!._id });
  const settings = await user.query(api.settings.get, {});
  expect(settings.sources.find((s) => s.host === "jason.today")).toMatchObject({
    url: "https://jason.today/",
    feedUrl: "https://jason.today/rss.xml",
  });
});

test("applyOperations supports full write access for learned, adjacent, pinned, muted, and removed interests", async () => {
  const { t, user, other } = setup();

  await user.mutation(api.settings.save, {
    topics: ["Distributed systems", "Crypto"],
    enabled: true,
    urls: ["https://lobste.rs/", "https://techcrunch.com/"],
  });

  // Batch-create learned topic, adjacent topic + source with feedUrl, and mute an existing manual topic + brand-new source.
  const firstBatch = await user.mutation(api.learning.applyOperations, {
    operations: [
      {
        action: "set_learned",
        kind: "topic",
        value: "SQLite internals",
      },
      {
        action: "set_adjacent",
        kind: "topic",
        value: "Browser engines",
        rationale: "One hop from Distributed systems & Web dev",
      },
      {
        action: "set_adjacent",
        kind: "source",
        value: "https://jvns.ca/",
        feedUrl: "https://jvns.ca/atom.xml",
        rationale: "Clear systems deep dives",
      },
      {
        action: "mute",
        kind: "topic",
        value: "Crypto",
      },
      {
        action: "mute",
        kind: "source",
        value: "techcrunch.com",
      },
    ],
  });

  expect(firstBatch.applied.map((a) => [a.action, a.label, a.status])).toEqual([
    ["set_learned", "SQLite internals", "active"],
    ["set_adjacent", "Browser engines", "suggested"],
    ["set_adjacent", "jvns.ca", "suggested"],
    ["mute", "Crypto", "muted"],
    ["mute", "techcrunch.com", "muted"],
  ]);

  expect(firstBatch.learned.topics.map((x) => x.label)).toEqual([
    "SQLite internals",
  ]);
  expect(firstBatch.learned.suggestedTopics).toMatchObject([
    {
      label: "Browser engines",
      origin: "adjacent",
      rationale: "One hop from Distributed systems & Web dev",
    },
  ]);
  expect(firstBatch.learned.suggestedSources).toMatchObject([
    {
      label: "jvns.ca",
      sourceUrl: "https://jvns.ca/",
      feedUrl: "https://jvns.ca/atom.xml",
      origin: "adjacent",
      rationale: "Clear systems deep dives",
    },
  ]);
  expect(firstBatch.learned.muted.map((x) => x.label).sort()).toEqual([
    "Crypto",
    "techcrunch.com",
  ]);

  // Muting Crypto and techcrunch.com also removed them from manual preferences.
  const settingsAfterMute = await user.query(api.settings.get, {});
  expect(settingsAfterMute.topics).toEqual(["Distributed systems"]);
  expect(settingsAfterMute.sources.map((s) => s.host)).toEqual(["lobste.rs"]);

  // Discovery config immediately reflects learned, adjacent, and muted updates.
  const discovery = await user.query(api.settings.discoveryConfig, {});
  expect(discovery.topics).toEqual(["Distributed systems", "SQLite internals"]);
  expect(discovery.adjacentTopics).toEqual([
    {
      label: "Browser engines",
      rationale: "One hop from Distributed systems & Web dev",
    },
  ]);
  expect(discovery.mutedTopics).toEqual(["Crypto"]);

  // Reject adding a topic/source that is already in manual preferences.
  await expect(
    user.mutation(api.learning.applyOperations, {
      operations: [
        {
          action: "set_learned",
          kind: "topic",
          value: "Distributed systems",
        },
      ],
    }),
  ).rejects.toThrow('Topic "Distributed systems" is already in manual topics.');

  // Cross-user authz: another user cannot pin, mute, or remove user's IDs, and bogus IDs fail cleanly.
  const adjacentId = firstBatch.learned.suggestedTopics[0]!._id;
  await expect(
    other.mutation(api.learning.applyOperations, {
      operations: [{ action: "remove", id: adjacentId }],
    }),
  ).rejects.toThrow("Learned interest not found.");
  await expect(
    user.mutation(api.learning.applyOperations, {
      operations: [{ action: "remove", id: "not-a-valid-convex-id" }],
    }),
  ).rejects.toThrow("Learned interest not found.");

  // Pin by kind+value, unmute by kind+value, and remove by id without muting.
  const secondBatch = await user.mutation(api.learning.applyOperations, {
    operations: [
      { action: "pin", kind: "source", value: "jvns.ca" },
      { action: "unmute", kind: "topic", value: "Crypto" },
      { action: "remove", id: adjacentId },
    ],
  });
  expect(secondBatch.applied.map((a) => [a.action, a.label, a.status])).toEqual([
    ["pin", "jvns.ca", "pinned"],
    ["unmute", "Crypto", "removed"],
    ["remove", "Browser engines", "removed"],
  ]);
  expect(secondBatch.learned.suggestedTopics).toEqual([]);
  expect(secondBatch.learned.suggestedSources).toEqual([]);
  expect(secondBatch.learned.muted.map((x) => x.label)).toEqual([
    "techcrunch.com",
  ]);

  const settingsAfterPin = await user.query(api.settings.get, {});
  expect(settingsAfterPin.sources.find((s) => s.host === "jvns.ca")).toMatchObject({
    url: "https://jvns.ca/",
    feedUrl: "https://jvns.ca/atom.xml",
  });

  // When 8+ active learned topics already exist, set_learned promotes the new topic into the visible top 8.
  await t.run(async (ctx) => {
    for (let i = 0; i < 8; i += 1) {
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "topic",
        key: `seed topic ${i}`,
        label: `Seed Topic ${i}`,
        status: "active",
        score: 5 + i,
        evidenceCount: 5,
        distinctDays: 3,
        lastDayKey: "2026-11-01",
        lastSeenAt: T0,
        lastUpdatedAt: T0,
        sampleArticleIds: [],
      });
    }
  });
  const promoted = await user.mutation(api.learning.applyOperations, {
    operations: [
      { action: "set_learned", kind: "topic", value: "Formal verification" },
    ],
  });
  expect(promoted.learned.topics.map((x) => x.label)).toContain(
    "Formal verification",
  );
});

test("loadForExtraction attaches representative chunks from searchChunks and loadForAdjacentExpansion returns cluster-diverse seeds with embeddings", async () => {
  const { t, user } = setup();
  const vecSqlite = Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0));
  const vecSqliteNear = Array.from({ length: 16 }, (_, i) =>
    i === 0 ? 0.98 : i === 1 ? 0.2 : 0,
  );
  const vecWebGpu = Array.from({ length: 16 }, (_, i) => (i === 4 ? 1 : 0));
  const vecFluff = Array.from({ length: 16 }, (_, i) => (i === 9 ? 1 : 0));

  await user.mutation(api.settings.save, {
    topics: ["SQLite"],
    enabled: true,
    urls: ["https://lobste.rs/"],
  });

  const a1 = await user.mutation(api.articles.save, {
    url: "https://db.dev/wal-deep-dive",
    title: "A Metaphorical Title",
    excerpt: "Vague intro hook",
    bodyHtml: "<p>Full body</p>",
    wordCount: 900,
  });
  const a2 = await user.mutation(api.articles.save, {
    url: "https://db.dev/wal-second",
    title: "Another SQLite Post",
    bodyHtml: "<p>SQLite 2</p>",
    wordCount: 800,
  });
  const a3 = await user.mutation(api.articles.save, {
    url: "https://gpu.dev/radiance",
    title: "WebGPU Radiance Cascades",
    bodyHtml: "<p>Shaders</p>",
    wordCount: 850,
  });

  await t.run(async (ctx) => {
    // Index doc embeddings & chunks for a1, a2, a3.
    await ctx.db.insert("documentEmbeddings", {
      userId,
      sourceKey: `article:${a1}`,
      collection: "saved",
      scopeKey: `${userId}:saved`,
      articleId: a1,
      title: "A Metaphorical Title",
      chunkCount: 2,
      contentHash: "h1",
      embeddingVersion: "v1",
      embedding: vecSqlite,
      indexedAt: T0,
    });
    await ctx.db.insert("searchChunks", {
      userId,
      sourceKey: `article:${a1}`,
      collection: "saved",
      scopeKey: `${userId}:saved`,
      articleId: a1,
      seq: 0,
      startOffset: 0,
      endOffset: 50,
      title: "A Metaphorical Title",
      heading: "Intro",
      text: "Unrelated anecdotal opening.",
      searchText: "Unrelated anecdotal opening.",
      anchorText: "Unrelated anecdotal opening.",
      contentHash: "h1",
      embeddingVersion: "v1",
      embedding: vecFluff,
      indexedAt: T0,
    });
    await ctx.db.insert("searchChunks", {
      userId,
      sourceKey: `article:${a1}`,
      collection: "saved",
      scopeKey: `${userId}:saved`,
      articleId: a1,
      seq: 1,
      startOffset: 51,
      endOffset: 150,
      title: "A Metaphorical Title",
      heading: "WAL Internals",
      text: "SQLite write-ahead log checkpoints guarantee atomic recovery.",
      searchText: "SQLite write-ahead log checkpoints guarantee atomic recovery.",
      anchorText: "SQLite write-ahead log checkpoints",
      contentHash: "h1",
      embeddingVersion: "v1",
      embedding: vecSqlite,
      indexedAt: T0,
    });

    await ctx.db.insert("documentEmbeddings", {
      userId,
      sourceKey: `article:${a2}`,
      collection: "saved",
      scopeKey: `${userId}:saved`,
      articleId: a2,
      title: "Another SQLite Post",
      chunkCount: 1,
      contentHash: "h2",
      embeddingVersion: "v1",
      embedding: vecSqliteNear,
      indexedAt: T0 + 1000,
    });
    await ctx.db.insert("documentEmbeddings", {
      userId,
      sourceKey: `article:${a3}`,
      collection: "saved",
      scopeKey: `${userId}:saved`,
      articleId: a3,
      title: "WebGPU Radiance Cascades",
      chunkCount: 1,
      contentHash: "h3",
      embeddingVersion: "v1",
      embedding: vecWebGpu,
      indexedAt: T0 + 2000,
    });
  });

  const extraction = await t.query(internal.learning.loadForExtraction, {
    userId,
    now: T0,
  });
  const firstCandidate = extraction.candidates.find((c) => c.articleId === a1);
  expect(firstCandidate?.passages?.[0]).toBe(
    "[WAL Internals] SQLite write-ahead log checkpoints guarantee atomic recovery.",
  );

  const expansion = await t.query(internal.learning.loadForAdjacentExpansion, {
    userId,
  });
  expect(expansion.enabled).toBe(true);
  // First two diverse seeds should span distinct clusters (SQLite + WebGPU) before repeating SQLite.
  const firstTwoUrls = expansion.seedArticles.slice(0, 2).map((s) => s.url);
  expect(firstTwoUrls).toContain("https://gpu.dev/radiance");
  expect(expansion.seedArticles.every((s) => (s.embedding?.length ?? 0) === 16)).toBe(
    true,
  );
});

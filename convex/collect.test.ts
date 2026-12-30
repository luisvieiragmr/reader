/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const searchFindsDetailedMock = vi.fn();
const extractArticleMock = vi.fn();

vi.mock("../shared/search-finds", () => ({
  searchFindsDetailed: (...args: unknown[]) => searchFindsDetailedMock(...args),
}));

vi.mock("../src/lib/extract-article", () => ({
  extractArticle: (...args: unknown[]) => extractArticleMock(...args),
}));

const modules = import.meta.glob("./**/*.ts");

beforeEach(() => {
  searchFindsDetailedMock.mockReset();
  extractArticleMock.mockReset();
  vi.stubEnv("EXA_API_KEY", "exa-test-key");
  vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("the next run advances once for the due time that was read", async () => {
  const t = convexTest(schema, modules);
  const userId = "https://clerk.example.com|due";
  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["AI"],
      enabled: true,
      nextRunAt: 10,
    });
  });

  const first = await t.mutation(internal.settings.advanceNextRun, {
    userId,
    expectedNextRunAt: 10,
    nextRunAt: 20,
  });
  const second = await t.mutation(internal.settings.advanceNextRun, {
    userId,
    expectedNextRunAt: 10,
    nextRunAt: 30,
  });
  expect(first).toEqual({ updated: true });
  expect(second).toEqual({ updated: false });

  const row = await t.run(async (ctx) => {
    return await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
  });
  expect(row?.nextRunAt).toBe(20);
});

test("runForUser wires hostAffinity, records source health, dedups knownUrls while materializing pending finds, and forwards scores", async () => {
  const t = convexTest(schema, modules);
  const issuer = "https://clerk.example.com";
  const subject = "reader_collect";
  const userId = `${issuer}|${subject}`;
  const user = t.withIdentity({ issuer, subject, tokenIdentifier: userId });

  const expectedNextRunAt = Date.now() + 60_000;
  const fetchedAt = 1_760_000_000_000;

  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["AI", "Rust"],
      enabled: true,
      nextRunAt: expectedNextRunAt,
    });
    await ctx.db.insert("sources", {
      userId,
      url: "https://simonwillison.net/",
      host: "simonwillison.net",
      position: 0,
      lastError: "stale error",
    });
    await ctx.db.insert("sources", {
      userId,
      url: "https://news.ycombinator.com/",
      host: "news.ycombinator.com",
      position: 1,
    });

    // Existing saved find -> positive affinity for simonwillison.net & in knownUrls
    const savedArticleId = await ctx.db.insert("articles", {
      userId,
      url: "https://simonwillison.net/2026/saved-post/",
      title: "Already saved",
      bodyHtml: "<p>Saved</p>",
      wordCount: 300,
      origin: "saved",
    });
    await ctx.db.insert("finds", {
      userId,
      url: "https://simonwillison.net/2026/saved-post/",
      host: "simonwillison.net",
      title: "Already saved",
      articleId: savedArticleId,
      status: "saved",
    });

    // Existing dismissed find -> negative affinity for spam.example & in knownUrls
    await ctx.db.insert("finds", {
      userId,
      url: "https://spam.example/dismissed-post",
      host: "spam.example",
      title: "Dismissed",
      status: "dismissed",
    });

    // Pending find (status "new", NO articleId) -> MUST NOT be skipped by knownUrls!
    await ctx.db.insert("finds", {
      userId,
      url: "https://simonwillison.net/2026/pending-post/",
      host: "simonwillison.net",
      title: "Pending find",
      status: "new",
    });
  });

  searchFindsDetailedMock.mockResolvedValue({
    articles: [
      {
        url: "https://simonwillison.net/2026/saved-post/",
        title: "Already saved",
        host: "simonwillison.net",
        score: 0.99,
      },
      {
        url: "https://spam.example/dismissed-post",
        title: "Dismissed",
        host: "spam.example",
        score: 0.95,
      },
      {
        url: "https://simonwillison.net/2026/fresh-high-score/",
        title: "Fresh high score",
        host: "simonwillison.net",
        score: 0.91,
      },
      {
        url: "https://blog.rust-lang.org/2026/fresh-mid-score/",
        title: "Fresh mid score",
        host: "blog.rust-lang.org",
        score: 0.62,
      },
    ],
    sourceUpdates: [
      {
        url: "https://simonwillison.net/",
        kind: "publication",
        feedUrl: "https://simonwillison.net/atom/everything/",
        lastFetchedAt: fetchedAt,
        itemCount: 12,
      },
      {
        url: "https://news.ycombinator.com/",
        kind: "aggregator",
        lastFetchedAt: fetchedAt,
        lastError: "HTTP 503",
        itemCount: 0,
      },
    ],
  });

  extractArticleMock.mockImplementation(async (url: string) => ({
    url,
    title: `Extracted ${url}`,
    bodyHtml: "<p>Full body text</p>",
    wordCount: 500,
    excerpt: "Short excerpt",
    publishedAt: fetchedAt - 3600,
  }));

  await t.action(internal.collect.runForUser, {
    userId,
    expectedNextRunAt,
  });

  // 1. Verify searchFindsDetailed received keys, topics, sources, and hostAffinity
  expect(searchFindsDetailedMock).toHaveBeenCalledTimes(1);
  expect(searchFindsDetailedMock).toHaveBeenCalledWith(
    expect.objectContaining({
      apiKey: "exa-test-key",
      openaiApiKey: "openai-test-key",
      topics: ["AI", "Rust"],
      hostAffinity: {
        "simonwillison.net": 1,
        "spam.example": -1,
      },
    }),
  );

  // 2. Verify pre-extraction dedup skipped already-saved & dismissed URLs,
  //    while still extracting fresh URLs AND the pending URL without articleId.
  const extractedUrls = extractArticleMock.mock.calls.map((call) => call[0]);
  expect(extractedUrls).toHaveLength(3);
  expect(extractedUrls).toEqual(
    expect.arrayContaining([
      "https://simonwillison.net/2026/fresh-high-score/",
      "https://blog.rust-lang.org/2026/fresh-mid-score/",
      "https://simonwillison.net/2026/pending-post/",
    ]),
  );
  expect(extractedUrls).not.toContain(
    "https://simonwillison.net/2026/saved-post/",
  );
  expect(extractedUrls).not.toContain("https://spam.example/dismissed-post");

  // 3. Verify source health updates were persisted (and stale lastError cleared)
  const settings = await user.query(api.settings.get, {});
  const simon = settings.sources.find((s) => s.host === "simonwillison.net");
  const hn = settings.sources.find((s) => s.host === "news.ycombinator.com");
  expect(simon).toMatchObject({
    kind: "publication",
    feedUrl: "https://simonwillison.net/atom/everything/",
    lastFetchedAt: fetchedAt,
    itemCount: 12,
  });
  expect(simon?.lastError).toBeUndefined();
  expect(hn).toMatchObject({
    kind: "aggregator",
    lastFetchedAt: fetchedAt,
    lastError: "HTTP 503",
    itemCount: 0,
  });

  // 4. Verify scores were forwarded and pending find got its articleId populated
  const finds = await user.query(api.finds.list, {});
  expect(finds.map((f) => ({ url: f.url, score: f.score, hasArticle: Boolean(f.articleId) }))).toEqual([
    {
      url: "https://simonwillison.net/2026/fresh-high-score/",
      score: 0.91,
      hasArticle: true,
    },
    {
      url: "https://blog.rust-lang.org/2026/fresh-mid-score/",
      score: 0.62,
      hasArticle: true,
    },
    {
      url: "https://simonwillison.net/2026/pending-post/",
      score: undefined,
      hasArticle: true,
    },
  ]);
});

test("runForUser advances nextRunAt to retry window when search fails", async () => {
  const t = convexTest(schema, modules);
  const userId = "https://clerk.example.com|retry_user";
  const expectedNextRunAt = Date.now() + 10_000;

  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["AI"],
      enabled: true,
      nextRunAt: expectedNextRunAt,
    });
    await ctx.db.insert("sources", {
      userId,
      url: "https://simonwillison.net/",
      host: "simonwillison.net",
      position: 0,
    });
  });

  searchFindsDetailedMock.mockRejectedValue(new Error("Exa timeout"));
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const before = Date.now();
  await t.action(internal.collect.runForUser, {
    userId,
    expectedNextRunAt,
  });
  consoleSpy.mockRestore();

  const row = await t.run(async (ctx) => {
    return await ctx.db
      .query("preferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
  });
  expect(row?.nextRunAt).toBeGreaterThanOrEqual(before + 60 * 60 * 1000 - 1000);
});

test("tasteProfileForUser loads highlight chunks, finished/saved document embeddings, and dismissed finds/briefs and forwards them to searchFindsDetailed", async () => {
  const t = convexTest(schema, modules);
  const userId = "https://clerk.example.com|taste_user";
  const now = Date.now();
  const expectedNextRunAt = now + 60_000;
  const vecA = Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0));
  const vecB = Array.from({ length: 16 }, (_, i) => (i === 1 ? 1 : 0));
  const vecNeg = Array.from({ length: 16 }, (_, i) => (i === 5 ? 1 : 0));

  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["SQLite"],
      enabled: true,
      nextRunAt: expectedNextRunAt,
    });
    await ctx.db.insert("sources", {
      userId,
      url: "https://sqlite.dev/",
      host: "sqlite.dev",
      position: 0,
    });

    const savedId = await ctx.db.insert("articles", {
      userId,
      url: "https://sqlite.dev/wal",
      title: "SQLite WAL Deep Dive",
      bodyHtml: "<p>WAL</p>",
      wordCount: 400,
      origin: "saved",
    });
    await ctx.db.insert("engagement", {
      userId,
      articleId: savedId,
      firstOpenedAt: now - 10_000,
      lastOpenedAt: now - 5_000,
      openCount: 1,
      dwellMs: 40_000,
      maxProgress: 95,
      updatedAt: now - 5_000,
    });
    await ctx.db.insert("documentEmbeddings", {
      userId,
      sourceKey: `article:${savedId}`,
      collection: "saved",
      scopeKey: `${userId}:saved`,
      articleId: savedId,
      title: "SQLite WAL Deep Dive",
      chunkCount: 1,
      contentHash: "hash-a",
      embeddingVersion: "v1",
      embedding: vecA,
      indexedAt: now - 4_000,
    });

    const hlId = await ctx.db.insert("highlights", {
      userId,
      articleId: savedId,
      quote: "WAL streams frames cleanly",
      startOffset: 0,
      endOffset: 26,
      color: "yellow",
      updatedAt: now - 3_000,
    });
    await ctx.db.insert("searchChunks", {
      userId,
      sourceKey: `highlight:${hlId}`,
      collection: "highlight",
      scopeKey: `${userId}:highlight`,
      articleId: savedId,
      highlightId: hlId,
      seq: 0,
      startOffset: 0,
      endOffset: 26,
      title: "SQLite WAL Deep Dive",
      text: "WAL streams frames cleanly",
      searchText: "WAL streams frames cleanly",
      anchorText: "WAL streams frames cleanly",
      contentHash: "hash-hl",
      embeddingVersion: "v1",
      embedding: vecB,
      indexedAt: now - 3_000,
    });

    // Dismissed find & dismissed brief with embedding -> negative anchors.
    await ctx.db.insert("finds", {
      userId,
      url: "https://noise.example/crypto",
      host: "noise.example",
      title: "Crypto Hype",
      excerpt: "Token launch",
      status: "dismissed",
    });
    const briefId = await ctx.db.insert("articles", {
      userId,
      url: "urn:reader:brief:dismissed",
      title: "Dismissed Brief",
      bodyHtml: "<p>Brief</p>",
      wordCount: 300,
      origin: "brief",
    });
    await ctx.db.insert("documentEmbeddings", {
      userId,
      sourceKey: `article:${briefId}`,
      collection: "brief",
      scopeKey: `${userId}:brief`,
      articleId: briefId,
      title: "Dismissed Brief",
      chunkCount: 1,
      contentHash: "hash-brief",
      embeddingVersion: "v1",
      embedding: vecNeg,
      indexedAt: now - 2_000,
    });
    await ctx.db.insert("researchRuns", {
      userId,
      from: now - 86_400_000,
      to: now - 1_000,
      status: "done",
      subject: "Dismissed Brief Topic",
      feedback: "dismissed",
      articleId: briefId,
    });
  });

  searchFindsDetailedMock.mockResolvedValue({
    articles: [],
    sourceUpdates: [],
  });

  await t.action(internal.collect.runForUser, {
    userId,
    expectedNextRunAt,
  });

  expect(searchFindsDetailedMock).toHaveBeenCalledTimes(1);
  const callArgs = searchFindsDetailedMock.mock.calls[0]![0] as {
    tasteProfile?: {
      positiveAnchors: Array<{ kind: string; title: string; isRecentRead: boolean }>;
      negativeAnchors: Array<{ kind: string; text?: string; embedding?: number[] }>;
    };
  };
  expect(callArgs.tasteProfile?.positiveAnchors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "highlight",
        title: "SQLite WAL Deep Dive",
        isRecentRead: true,
      }),
      expect.objectContaining({
        kind: "finished",
        title: "SQLite WAL Deep Dive",
        isRecentRead: true,
      }),
    ]),
  );
  expect(callArgs.tasteProfile?.negativeAnchors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "dismissed_find",
        text: "Crypto Hype — Token launch",
      }),
      expect.objectContaining({
        kind: "dismissed_brief",
        embedding: vecNeg,
      }),
    ]),
  );
});

test("runForUser forwards adjacentTopics with stored domain-tailored searchQuery to searchFindsDetailed", async () => {
  const t = convexTest(schema, modules);
  const userId = "https://clerk.example.com|cinema_user";
  const now = Date.now();
  const expectedNextRunAt = now + 60_000;

  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["Cinema"],
      enabled: true,
      autoLearnEnabled: true,
      nextRunAt: expectedNextRunAt,
    });
    await ctx.db.insert("sources", {
      userId,
      url: "https://filmjournal.example/",
      host: "filmjournal.example",
      position: 0,
    });
    await ctx.db.insert("learnedInterests", {
      userId,
      kind: "topic",
      key: "production design and spatial film",
      label: "Production design & spatial film",
      origin: "adjacent",
      rationale: "Bridges Cinema & Architecture",
      searchQuery: "film criticism essays on production design and architectural framing",
      status: "suggested",
      score: 1,
      evidenceCount: 0,
      distinctDays: 0,
      lastDayKey: "2026-12-29",
      lastSeenAt: now,
      lastUpdatedAt: now,
      sampleArticleIds: [],
    });
  });

  searchFindsDetailedMock.mockResolvedValue({
    articles: [],
    sourceUpdates: [],
  });

  await t.action(internal.collect.runForUser, {
    userId,
    expectedNextRunAt,
  });

  expect(searchFindsDetailedMock).toHaveBeenCalledWith(
    expect.objectContaining({
      topics: ["Cinema"],
      adjacentTopics: [
        {
          label: "Production design & spatial film",
          rationale: "Bridges Cinema & Architecture",
          searchQuery: "film criticism essays on production design and architectural framing",
        },
      ],
    }),
  );
});

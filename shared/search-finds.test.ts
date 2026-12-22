import { beforeEach, expect, test, vi } from "vitest";

const { exaSearchMock, exaGetContentsMock, generateTextMock } = vi.hoisted(() => ({
  exaSearchMock: vi.fn(),
  exaGetContentsMock: vi.fn(),
  generateTextMock: vi.fn(),
}));

vi.mock("exa-js", () => {
  return {
    default: class MockExa {
      search = exaSearchMock;
      getContents = exaGetContentsMock;
    },
  };
});

vi.mock("ai", () => ({
  generateText: generateTextMock,
  Output: {
    object: (config: unknown) => config,
  },
}));

vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: () => (model: string) => ({ model }),
}));

import {
  batchTopics,
  computeAffinityBonus,
  computeFreshnessScore,
  computeLexicalScore,
  rankFinds,
  searchFinds,
  searchFindsDetailed,
  selectLlmCandidates,
} from "./search-finds";

const NOW = Date.parse("2026-12-13T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  exaSearchMock.mockReset();
  exaGetContentsMock.mockReset();
  generateTextMock.mockReset();
  exaSearchMock.mockResolvedValue({ results: [] });
  exaGetContentsMock.mockResolvedValue({ results: [] });
});

test("batchTopics splits topics into 3-4 item groups and caps excessive batches cleanly", () => {
  expect(batchTopics(["AI", "Rust"])).toEqual([["AI", "Rust"]]);
  expect(
    batchTopics(["AI", "Rust", "SQLite", "Compilers", "TypeScript", "React", "Databases"]),
  ).toEqual([
    ["AI", "Rust", "SQLite", "Compilers"],
    ["TypeScript", "React", "Databases"],
  ]);

  const thirtyTopics = Array.from({ length: 30 }, (_, i) => `Topic ${i + 1}`);
  const batches = batchTopics(thirtyTopics);
  expect(batches.length).toBeLessThanOrEqual(5);
  expect(batches.flat()).toEqual(thirtyTopics);
});

test("uses feeds first, falls back to Exa getContents only for feedless sources, and batches Exa search with 14-day window", async () => {
  const atomFeed = `<?xml version="1.0"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <title>SQLite AI Vector Search</title>
      <link href="https://simonwillison.net/2026/Dec/12/sqlite-ai-vector-search/" rel="alternate" />
      <updated>2026-12-12T10:00:00Z</updated>
      <summary>Fast local vector search in SQLite.</summary>
    </entry>
  </feed>`;

  const fetcher = async (url: string) => {
    if (url === "https://simonwillison.net/") {
      return new Response(
        `<html><head><link rel="alternate" type="application/atom+xml" href="/atom/everything/" /></head><body><main><a href="/2026/Dec/12/sqlite-ai-vector-search/">Post</a></main></body></html>`,
        { status: 200 },
      );
    }
    if (url === "https://simonwillison.net/atom/everything/") {
      return new Response(atomFeed, { status: 200 });
    }
    if (url === "https://stripe.com/blog") {
      return new Response(
        `<html><head><title>Stripe Blog</title></head><body><main><a href="/blog/api-design">API</a></main></body></html>`,
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  exaGetContentsMock.mockResolvedValueOnce({
    results: [
      {
        url: "https://stripe.com/blog",
        title: "Stripe Blog",
        highlights: ["TypeScript API clients at Stripe scale"],
        extras: {
          links: ["https://stripe.com/blog/typescript-api-clients-at-scale"],
        },
      },
    ],
  });

  const result = await searchFindsDetailed({
    apiKey: "exa-key",
    now: NOW,
    topics: ["AI", "TypeScript", "SQLite", "Databases", "Compilers"],
    sources: [
      { url: "https://simonwillison.net/", host: "simonwillison.net" },
      { url: "https://stripe.com/blog", host: "stripe.com" },
    ],
    fetcher,
  });

  // 5 topics -> 2 batches, both with startPublishedDate = 14 days ago
  expect(exaSearchMock).toHaveBeenCalledTimes(2);
  const expectedStart = new Date(NOW - 14 * DAY_MS).toISOString();
  expect(exaSearchMock.mock.calls[0]?.[1]?.startPublishedDate).toBe(expectedStart);
  expect(exaSearchMock.mock.calls[1]?.[1]?.startPublishedDate).toBe(expectedStart);

  // Exa getContents ONLY called for feedless stripe.com/blog (NOT simonwillison.net!)
  expect(exaGetContentsMock).toHaveBeenCalledTimes(1);
  expect(exaGetContentsMock.mock.calls[0]?.[0]).toEqual(["https://stripe.com/blog"]);

  // Both direct publications kept!
  expect(result.articles.map((article) => article.url)).toEqual([
    "https://simonwillison.net/2026/Dec/12/sqlite-ai-vector-search/",
    "https://stripe.com/blog/typescript-api-clients-at-scale",
  ]);
  expect(result.articles[0]?.score).toBeGreaterThan(0);
  expect(result.sourceUpdates).toEqual([
    {
      url: "https://simonwillison.net/",
      kind: "publication",
      feedUrl: "https://simonwillison.net/atom/everything/",
      lastFetchedAt: NOW,
      itemCount: 1,
    },
    {
      url: "https://stripe.com/blog",
      kind: "publication",
      lastFetchedAt: NOW,
      itemCount: 1,
    },
  ]);
});

test("skips Exa getContents completely when all sources have working feeds", async () => {
  const fetcher = async () =>
    new Response(
      `<rss version="2.0"><channel><item>
        <title>TypeScript 6 Compiler Notes</title>
        <link>https://blog.example.com/posts/ts-6-compiler</link>
        <pubDate>Sat, 12 Dec 2026 09:00:00 GMT</pubDate>
      </item></channel></rss>`,
      { status: 200 },
    );

  const articles = await searchFinds({
    apiKey: "exa-key",
    now: NOW,
    topics: ["TypeScript"],
    sources: [{ url: "https://blog.example.com/rss.xml", host: "blog.example.com" }],
    fetcher,
  });

  expect(exaGetContentsMock).not.toHaveBeenCalled();
  expect(articles).toHaveLength(1);
  expect(articles[0]?.url).toBe("https://blog.example.com/posts/ts-6-compiler");
});

test("runs batched gpt-5.4-mini relevance scoring when openaiApiKey is provided and falls back gracefully on failure", async () => {
  const rss = `<rss version="2.0"><channel>
    <item>
      <title>B-Tree Compaction Internals</title>
      <link>https://internals.dev/posts/btree-compaction</link>
      <pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Weekend Sourdough Recipe</title>
      <link>https://internals.dev/posts/sourdough-recipe</link>
      <pubDate>Sat, 12 Dec 2026 11:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const fetcher = async () => new Response(rss, { status: 200 });

  // LLM reads the prompt and scores "B-Tree Compaction Internals" high for "databases" even without exact word match
  generateTextMock.mockImplementationOnce(async ({ prompt }: { prompt: string }) => {
    const scores: Array<{ index: number; relevance: number }> = [];
    for (const line of prompt.split("\n")) {
      const match = line.match(/^\[(\d+)\]\s+(.*)$/);
      if (!match) {
        continue;
      }
      const index = Number(match[1]);
      const relevance = match[2].includes("B-Tree Compaction") ? 0.92 : 0.04;
      scores.push({ index, relevance });
    }
    return { output: { scores } };
  });

  const llmRanked = await searchFinds({
    apiKey: "exa-key",
    openaiApiKey: "openai-key",
    now: NOW,
    topics: ["databases"],
    sources: [{ url: "https://internals.dev/rss.xml", host: "internals.dev" }],
    fetcher,
  });

  expect(generateTextMock).toHaveBeenCalledTimes(1);
  expect(llmRanked.map((article) => article.url)).toEqual([
    "https://internals.dev/posts/btree-compaction",
  ]);

  // Now simulate LLM failure -> graceful fallback to lexical + Exa semantic scoring
  generateTextMock.mockRejectedValueOnce(new Error("rate limited"));
  exaSearchMock.mockResolvedValueOnce({
    results: [
      {
        url: "https://internals.dev/posts/btree-compaction",
        title: "B-Tree Compaction Internals",
        publishedDate: "2026-12-12T10:00:00Z",
      },
    ],
  });

  const fallbackRanked = await searchFinds({
    apiKey: "exa-key",
    openaiApiKey: "openai-key",
    now: NOW,
    topics: ["databases"],
    sources: [{ url: "https://internals.dev/rss.xml", host: "internals.dev" }],
    fetcher,
  });

  expect(fallbackRanked.map((article) => article.url)).toEqual([
    "https://internals.dev/posts/btree-compaction",
  ]);
});

test("composite ranking combines freshness decay, hostAffinity, and per-host diversity cap", () => {
  expect(computeFreshnessScore(NOW - 1 * DAY_MS, NOW)).toBeGreaterThan(
    computeFreshnessScore(NOW - 10 * DAY_MS, NOW),
  );
  expect(computeAffinityBonus("loved.dev", { "loved.dev": 4 })).toBeGreaterThan(0);
  expect(computeAffinityBonus("muted.dev", { "muted.dev": -4 })).toBeLessThan(0);

  const candidates = [
    // 6 items on spammy.dev (all fresh & matching AI) -> should be capped at 4
    ...Array.from({ length: 6 }, (_, i) => ({
      url: `https://spammy.dev/posts/ai-post-${i + 1}`,
      host: "spammy.dev",
      title: `AI Engineering Post ${i + 1}`,
      publishedAt: NOW - (i + 1) * 3600_000,
    })),
    // Loved host with same age beats dismissed host
    {
      url: "https://loved.dev/posts/ai-systems",
      host: "loved.dev",
      title: "AI Systems Architecture",
      publishedAt: NOW - 2 * DAY_MS,
    },
    {
      url: "https://dismissed.dev/posts/ai-systems",
      host: "dismissed.dev",
      title: "AI Systems Architecture",
      publishedAt: NOW - 2 * DAY_MS,
    },
    // Older item on neutral host ranks below newer item on neutral host
    {
      url: "https://neutral.dev/posts/ai-old",
      host: "neutral.dev",
      title: "AI Runtime Notes",
      publishedAt: NOW - 12 * DAY_MS,
    },
    {
      url: "https://neutral.dev/posts/ai-new",
      host: "neutral.dev",
      title: "AI Runtime Notes",
      publishedAt: NOW - 2 * 3600_000,
    },
  ];

  const ranked = rankFinds({
    candidates,
    topics: ["AI"],
    hostAffinity: {
      "loved.dev": 5,
      "dismissed.dev": -5,
    },
    now: NOW,
  });

  // Per-host diversity cap: max 4 items from spammy.dev
  const spammyCount = ranked.filter((item) => item.host === "spammy.dev").length;
  expect(spammyCount).toBe(4);

  // Loved host ranks above dismissed host
  const lovedIndex = ranked.findIndex((item) => item.host === "loved.dev");
  const dismissedIndex = ranked.findIndex((item) => item.host === "dismissed.dev");
  expect(lovedIndex).toBeGreaterThanOrEqual(0);
  expect(dismissedIndex).toBeGreaterThan(lovedIndex);

  // Newer neutral item ranks above older neutral item
  const newNeutral = ranked.findIndex((item) => item.url.endsWith("/ai-new"));
  const oldNeutral = ranked.findIndex((item) => item.url.endsWith("/ai-old"));
  expect(newNeutral).toBeLessThan(oldNeutral);

  // Sorted strictly descending by score
  for (let i = 1; i < ranked.length; i += 1) {
    expect(ranked[i - 1]!.score).toBeGreaterThanOrEqual(ranked[i]!.score);
  }
});

test("deduplicates knownUrls before LLM scoring and MAX_FINDS capping, and filters localized/case-study noise", async () => {
  const rss = `<rss version="2.0"><channel>
    <item>
      <title>Already Seen AI Story</title>
      <link>https://seen.dev/posts/already-seen</link>
      <pubDate>Sat, 12 Dec 2026 11:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Opus 5.6 and Sonnet 5.6</title>
      <link>https://anthropic.com/claude-opus-5-6</link>
      <pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Romanian duplicate</title>
      <link>https://openai.com/ro-RO/index/balyasny/</link>
      <pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Customer story fluff</title>
      <link>https://openai.com/business/customer-stories/qodo/</link>
      <pubDate>Sat, 12 Dec 2026 10:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  generateTextMock.mockImplementationOnce(async ({ prompt }: { prompt: string }) => {
    expect(prompt).not.toContain("Already Seen AI Story");
    expect(prompt).not.toContain("Romanian duplicate");
    expect(prompt).not.toContain("Customer story fluff");
    expect(prompt).toContain("Opus 5.6 and Sonnet 5.6");
    return { output: { scores: [{ index: 0, relevance: 0.95 }] } };
  });

  const articles = await searchFinds({
    apiKey: "exa-key",
    openaiApiKey: "openai-key",
    now: NOW,
    topics: ["Applied AI"],
    sources: [{ url: "https://news.ycombinator.com/rss", host: "news.ycombinator.com" }],
    knownUrls: ["https://www.seen.dev/posts/already-seen"],
    fetcher: async () => new Response(rss, { status: 200 }),
  });

  expect(articles.map((a) => a.url)).toEqual(["https://anthropic.com/claude-opus-5-6"]);
});

test("selectLlmCandidates stratifies across sources so high-volume feeds never starve aggregators", () => {
  const rpsItems = Array.from({ length: 40 }, (_, i) => ({
    url: `https://rockpapershotgun.com/game-${i}`,
    host: "rockpapershotgun.com",
    title: `Game ${i}`,
    sourceUrl: "https://rockpapershotgun.com/",
    publishedAt: NOW - i * 3600_000,
    sourceRank: i,
  }));
  const hnItems = Array.from({ length: 15 }, (_, i) => ({
    url: `https://blog${i}.dev/post`,
    host: `blog${i}.dev`,
    title: `HN Story ${i}`,
    sourceUrl: "https://news.ycombinator.com/",
    sourceRank: i,
  }));
  const learnedItems = Array.from({ length: 15 }, (_, i) => ({
    url: `https://openai.com/index/post-${i}`,
    host: "openai.com",
    title: `OpenAI Post ${i}`,
    sourceUrl: "https://openai.com/",
    sourceRank: i,
  }));

  const pool = selectLlmCandidates({
    candidates: [...rpsItems, ...hnItems, ...learnedItems],
    sources: [
      { url: "https://rockpapershotgun.com/", host: "rockpapershotgun.com" },
      { url: "https://news.ycombinator.com/", host: "news.ycombinator.com" },
      { url: "https://openai.com/", host: "openai.com", learned: true },
    ],
    learnedSourceUrls: new Set(["https://openai.com/"]),
    now: NOW,
    maxCandidates: 40,
  });

  const hnCount = pool.filter((c) => c.sourceUrl === "https://news.ycombinator.com/").length;
  const learnedCount = pool.filter((c) => c.sourceUrl === "https://openai.com/").length;
  expect(hnCount).toBe(15);
  expect(learnedCount).toBeLessThanOrEqual(8);
});

test("rankFinds caps learned sources (including subdomains), boosts cross-source stories, and ensures per-source fairness", () => {
  const candidates = [
    // 4 items from learned openai.com + developers.openai.com -> capped at 2 total across learned root
    ...Array.from({ length: 2 }, (_, i) => ({
      url: `https://openai.com/index/story-${i}`,
      host: "openai.com",
      title: `OpenAI AI Story ${i}`,
      sourceUrl: "https://openai.com/",
      sourceUrls: ["https://openai.com/"],
      publishedAt: NOW - 1000,
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      url: `https://developers.openai.com/blog/dev-${i}`,
      host: "developers.openai.com",
      title: `OpenAI Dev AI Story ${i}`,
      sourceUrl: "https://openai.com/",
      sourceUrls: ["https://openai.com/"],
      publishedAt: NOW - 1000,
    })),
    // 8 high-scoring items from manual source A
    ...Array.from({ length: 8 }, (_, i) => ({
      url: `https://site-a-${i}.dev/ai-post`,
      host: `site-a-${i}.dev`,
      title: `AI Deep Dive A${i}`,
      sourceUrl: "https://source-a.example/",
      sourceUrls: ["https://source-a.example/"],
      publishedAt: NOW - 1000,
    })),
    // 2 solid items from manual source B (slightly lower relevance, must still get fair slots)
    {
      url: "https://site-b-1.dev/post",
      host: "site-b-1.dev",
      title: "Solid B1",
      sourceUrl: "https://source-b.example/",
      sourceUrls: ["https://source-b.example/"],
      publishedAt: NOW - 1000,
    },
    // Cross-source item appearing on both A and B gets boosted
    {
      url: "https://shared.dev/opus-5-6",
      host: "shared.dev",
      title: "Opus 5.6 Cross Source",
      sourceUrl: "https://source-a.example/",
      sourceUrls: ["https://source-a.example/", "https://source-b.example/"],
      publishedAt: NOW - 1000,
    },
  ];

  const llmScores = new Map<number, number>();
  candidates.forEach((_, idx) => {
    llmScores.set(idx, idx < 4 ? 0.95 : idx < 12 ? 0.85 : idx === 12 ? 0.65 : 0.85);
  });

  const ranked = rankFinds({
    candidates,
    topics: ["Applied AI"],
    llmScores,
    learnedSourceUrls: ["https://openai.com/"],
    now: NOW,
    maxFinds: 8,
  });

  const openaiCount = ranked.filter(
    (item) => item.host === "openai.com" || item.host === "developers.openai.com",
  ).length;
  expect(openaiCount).toBeLessThanOrEqual(2);
  expect(ranked[0]?.url).toBe("https://shared.dev/opus-5-6");
  expect(ranked.some((item) => item.url === "https://site-b-1.dev/post")).toBe(true);
});

test("computeLexicalScore handles short multi-word technical topics like Applied AI and Web dev", () => {
  expect(
    computeLexicalScore(
      { url: "https://example.com/ai-agents", title: "New AI Agent Patterns" },
      ["Applied AI"],
    ),
  ).toBeGreaterThan(0);
  expect(
    computeLexicalScore(
      { url: "https://example.com/web-platform", title: "Improving the web platform" },
      ["Web dev"],
    ),
  ).toBeGreaterThan(0);
});

test("rankFinds reserves bounded explore slots for adjacent standouts without letting them crowd out core finds", () => {
  const coreCandidates = Array.from({ length: 10 }, (_, i) => ({
    url: `https://core-${i}.dev/ai-post`,
    host: `core-${i}.dev`,
    title: `Core AI Post ${i}`,
    sourceUrl: "https://lobste.rs/",
    sourceUrls: ["https://lobste.rs/"],
    publishedAt: NOW - 1000,
  }));
  const adjacentCandidates = [
    {
      url: "https://meta.dev/post-quantum",
      host: "meta.dev",
      title: "Post-Quantum Cryptography Migration",
      sourceUrl: "https://engineeringblogs.xyz/",
      sourceUrls: ["https://engineeringblogs.xyz/"],
      publishedAt: NOW - 1000,
    },
    {
      url: "https://webgpu.dev/radiance",
      host: "webgpu.dev",
      title: "WebGPU Radiance Cascades",
      discoveryKind: "adjacent" as const,
      discoveryNote: "Adjacent · WebGPU & browser graphics",
      publishedAt: NOW - 1000,
    },
    {
      url: "https://extra-adjacent.dev/third",
      host: "extra-adjacent.dev",
      title: "Third Adjacent Story",
      discoveryKind: "adjacent" as const,
      discoveryNote: "Adjacent · Browser engines",
      publishedAt: NOW - 1000,
    },
  ];

  const all = [...coreCandidates, ...adjacentCandidates];
  const llmScores = new Map<number, { relevance: number; adjacent?: boolean }>();
  all.forEach((_, idx) => {
    if (idx < 10) {
      llmScores.set(idx, { relevance: 0.9, adjacent: false });
    } else if (idx === 10) {
      llmScores.set(idx, { relevance: 0.58, adjacent: true });
    } else if (idx === 11) {
      llmScores.set(idx, { relevance: 0.66, adjacent: true });
    } else {
      llmScores.set(idx, { relevance: 0.6, adjacent: true });
    }
  });

  const ranked = rankFinds({
    candidates: all,
    topics: ["Applied AI"],
    llmScores,
    now: NOW,
    maxFinds: 8,
    maxExploreFinds: 2,
  });

  const adjacentPicked = ranked.filter((item) => item.discoveryKind === "adjacent");
  const corePicked = ranked.filter((item) => item.discoveryKind === "core");
  expect(adjacentPicked).toHaveLength(2);
  expect(corePicked).toHaveLength(6);
  expect(adjacentPicked.map((a) => a.url).sort()).toEqual([
    "https://meta.dev/post-quantum",
    "https://webgpu.dev/radiance",
  ]);
});

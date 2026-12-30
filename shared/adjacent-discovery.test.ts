import { beforeEach, expect, test, vi } from "vitest";

const { exaSearchMock, exaFindSimilarMock, generateTextMock } = vi.hoisted(() => ({
  exaSearchMock: vi.fn(),
  exaFindSimilarMock: vi.fn(),
  generateTextMock: vi.fn(),
}));

vi.mock("exa-js", () => ({
  default: class MockExa {
    search = exaSearchMock;
    findSimilar = exaFindSimilarMock;
  },
}));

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
  discoverAdjacentSourcesAndArticles,
  generateAdjacentHypotheses,
  probeSourceFeedQuality,
} from "./adjacent-discovery";

const NOW = Date.parse("2026-12-22T12:00:00Z");

beforeEach(() => {
  exaSearchMock.mockReset();
  exaFindSimilarMock.mockReset();
  generateTextMock.mockReset();
  exaSearchMock.mockResolvedValue({ results: [] });
  exaFindSimilarMock.mockResolvedValue({ results: [] });
});

test("generateAdjacentHypotheses filters out existing, muted, and duplicate topics", async () => {
  generateTextMock.mockResolvedValueOnce({
    output: {
      hypotheses: [
        {
          label: "WebGPU & browser graphics",
          kind: "bridge",
          rationale: "Bridges Web dev & Gaming",
          searchQuery: "WebGPU browser graphics engineering deep dive",
        },
        {
          label: "Applied AI",
          kind: "neighbor",
          rationale: "Duplicate of existing topic",
          searchQuery: "applied ai",
        },
        {
          label: "Crypto trading",
          kind: "neighbor",
          rationale: "Muted topic",
          searchQuery: "crypto trading",
        },
        {
          label: "Browser engines & layout",
          kind: "neighbor",
          rationale: "One hop from Servo & Temporal",
          searchQuery: "browser engine layout engine internals",
        },
      ],
    },
  });

  const hypotheses = await generateAdjacentHypotheses({
    openaiApiKey: "openai-key",
    topics: ["Applied AI", "Web dev", "gaming"],
    mutedTopics: ["Crypto trading"],
    recentReads: [
      {
        url: "https://blogs.igalia.com/mrego/working-on-servo/",
        title: "Working on Servo",
        host: "blogs.igalia.com",
      },
    ],
  });

  expect(hypotheses.map((h) => h.label)).toEqual([
    "WebGPU & browser graphics",
    "Browser engines & layout",
  ]);
});

test("probeSourceFeedQuality verifies active RSS feeds and rejects feedless marketing sites", async () => {
  const activeRss = `<rss version="2.0"><channel>
    <item>
      <title>Post One</title>
      <link>https://indie.dev/post-1</link>
      <pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Post Two</title>
      <link>https://indie.dev/post-2</link>
      <pubDate>Thu, 10 Dec 2026 10:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const fetcher = async (url: string) => {
    if (url === "https://indie.dev/") {
      return new Response(
        `<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml" /></head><body>Blog</body></html>`,
        { status: 200 },
      );
    }
    if (url === "https://indie.dev/rss.xml") {
      return new Response(activeRss, { status: 200 });
    }
    if (url === "https://corp-fluff.com/") {
      return new Response(`<html><head><title>Corp</title></head><body>Buy now</body></html>`, {
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  };

  const good = await probeSourceFeedQuality({ host: "indie.dev", fetcher, now: NOW });
  expect(good).toEqual({
    url: "https://indie.dev/",
    feedUrl: "https://indie.dev/rss.xml",
    recentItemCount: 2,
  });

  const bad = await probeSourceFeedQuality({ host: "corp-fluff.com", fetcher, now: NOW });
  expect(bad).toBeNull();
});

test("discoverAdjacentSourcesAndArticles combines findSimilar + hypothesis search and verifies RSS feeds", async () => {
  exaFindSimilarMock.mockResolvedValueOnce({
    results: [
      {
        url: "https://graphics.dev/posts/radiance-cascades",
        title: "Radiance Cascades in WebGPU",
        publishedDate: "2026-12-20T10:00:00Z",
        highlights: ["Real-time 2D global illumination in the browser."],
      },
      {
        url: "https://existing.dev/posts/already-followed",
        title: "Should Be Excluded",
        publishedDate: "2026-12-21T10:00:00Z",
      },
    ],
  });

  exaSearchMock.mockResolvedValueOnce({
    results: [
      {
        url: "https://graphics.dev/posts/wgsl-compiler-notes",
        title: "WGSL Compiler Internals",
        publishedDate: "2026-12-19T10:00:00Z",
      },
      {
        url: "https://nofeed.example.com/blog/ai-agents",
        title: "Feedless Blog Post",
        publishedDate: "2026-12-21T10:00:00Z",
      },
    ],
  });

  const fetcher = async (url: string) => {
    if (url === "https://graphics.dev/") {
      return new Response(
        `<html><head><link rel="alternate" type="application/atom+xml" href="/atom.xml" /></head><body></body></html>`,
        { status: 200 },
      );
    }
    if (url === "https://graphics.dev/atom.xml") {
      return new Response(
        `<feed xmlns="http://www.w3.org/2005/Atom">
          <entry><title>A</title><link href="https://graphics.dev/posts/a"/><updated>2026-12-20T00:00:00Z</updated></entry>
          <entry><title>B</title><link href="https://graphics.dev/posts/b"/><updated>2026-12-15T00:00:00Z</updated></entry>
        </feed>`,
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const result = await discoverAdjacentSourcesAndArticles({
    exaApiKey: "exa-key",
    seedArticles: [
      {
        url: "https://jason.today/radiance-sweeping-post",
        title: "Radiance Sweeping",
        host: "jason.today",
      },
    ],
    hypotheses: [
      {
        label: "WebGPU & browser graphics",
        kind: "bridge",
        rationale: "Bridges Web dev & Gaming",
        searchQuery: "WebGPU browser graphics",
      },
    ],
    excludeHosts: ["existing.dev"],
    fetcher,
    now: NOW,
  });

  expect(result.suggestedSources).toHaveLength(1);
  expect(result.suggestedSources[0]).toMatchObject({
    host: "graphics.dev",
    url: "https://graphics.dev/",
    feedUrl: "https://graphics.dev/atom.xml",
    recentItemCount: 2,
  });
  expect(result.adjacentArticles.map((a) => a.url)).toContain(
    "https://graphics.dev/posts/radiance-cascades",
  );
  expect(result.adjacentArticles.map((a) => a.url)).not.toContain(
    "https://existing.dev/posts/already-followed",
  );
});

test("generateAdjacentHypotheses removes semantic duplicates of existing or muted topics and discoverAdjacentSourcesAndArticles selects cluster-diverse seeds", async () => {
  function vec(axes: Record<number, number>): number[] {
    const v = new Array<number>(16).fill(0);
    for (const [k, val] of Object.entries(axes)) {
      v[Number(k)] = val;
    }
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / norm);
  }

  generateTextMock.mockResolvedValueOnce({
    output: {
      hypotheses: [
        {
          label: "Agentic Coding Workflows",
          kind: "neighbor",
          rationale: "Near-synonym of existing AI Agents topic",
          searchQuery: "agentic coding workflows",
        },
        {
          label: "Digital Assets Trading",
          kind: "neighbor",
          rationale: "Near-synonym of muted Crypto trading",
          searchQuery: "digital assets trading",
        },
        {
          label: "WebGPU Shaders",
          kind: "bridge",
          rationale: "Bridges Web dev & graphics",
          searchQuery: "webgpu shader pipeline internals",
        },
      ],
    },
  });

  const hypotheses = await generateAdjacentHypotheses({
    openaiApiKey: "openai-key",
    topics: ["AI Agents"],
    mutedTopics: ["Crypto trading"],
    recentReads: [],
    embedTexts: async (values) =>
      values.map((label) => {
        if (/agent/i.test(label)) return vec({ 0: 1 });
        if (/crypto|digital assets/i.test(label)) return vec({ 3: 1 });
        return vec({ 7: 1 });
      }),
  });

  expect(hypotheses.map((h) => h.label)).toEqual(["WebGPU Shaders"]);

  // Cluster-diverse seed selection: 4 seeds where first two are in the same SQLite cluster;
  // findSimilar should receive 3 seeds spanning SQLite, WebGPU, and Compilers.
  exaFindSimilarMock.mockResolvedValue({ results: [] });
  await discoverAdjacentSourcesAndArticles({
    exaApiKey: "exa-key",
    seedArticles: [
      {
        url: "https://a.dev/sqlite-1",
        title: "SQLite WAL 1",
        host: "a.dev",
        embedding: vec({ 0: 1 }),
      },
      {
        url: "https://a.dev/sqlite-2",
        title: "SQLite WAL 2",
        host: "a.dev",
        embedding: vec({ 0: 0.99, 1: 0.1 }),
      },
      {
        url: "https://b.dev/webgpu-1",
        title: "WebGPU Lighting",
        host: "b.dev",
        embedding: vec({ 4: 1 }),
      },
      {
        url: "https://c.dev/compilers-1",
        title: "Compiler IR Passes",
        host: "c.dev",
        embedding: vec({ 8: 1 }),
      },
    ],
    hypotheses: [],
    excludeHosts: [],
    now: NOW,
  });

  expect(exaFindSimilarMock).toHaveBeenCalledTimes(3);
  const calledSeedUrls = exaFindSimilarMock.mock.calls.map((call) => call[0]);
  expect(calledSeedUrls).toEqual([
    "https://a.dev/sqlite-1",
    "https://b.dev/webgpu-1",
    "https://c.dev/compilers-1",
  ]);
});

test("generateAdjacentHypotheses uses domain-adaptive prompt guidance for non-technical interests like cinema", async () => {
  generateTextMock.mockResolvedValueOnce({
    output: {
      hypotheses: [
        {
          label: "Production design & spatial film",
          kind: "bridge",
          rationale: "Bridges Cinema & Architecture",
          searchQuery: "longform film criticism on production design and architectural framing",
        },
      ],
    },
  });

  const hypotheses = await generateAdjacentHypotheses({
    openaiApiKey: "openai-key",
    topics: ["Cinema", "Architecture"],
    recentReads: [
      {
        url: "https://mubi.com/notebook/posts/spatial-framing-in-tati",
        title: "Spatial Framing in Jacques Tati",
        host: "mubi.com",
      },
    ],
  });

  const call = generateTextMock.mock.calls[0]?.[0] as { system?: string } | undefined;
  expect(call?.system).toBeDefined();
  expect(call?.system?.toLowerCase()).not.toContain("indie engineering blogs");
  expect(hypotheses[0]).toMatchObject({
    label: "Production design & spatial film",
    searchQuery: "longform film criticism on production design and architectural framing",
  });
});

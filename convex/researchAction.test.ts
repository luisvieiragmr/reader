/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const planBriefMock = vi.fn();
const writeResearchArticleMock = vi.fn();
const planBriefVisualsMock = vi.fn();
const generateNanoBananaArtworkMock = vi.fn();

vi.mock("../shared/research-infer", () => ({
  planBrief: (...args: unknown[]) => planBriefMock(...args),
}));

vi.mock("../shared/research-search", () => ({
  writeResearchArticle: (...args: unknown[]) => writeResearchArticleMock(...args),
}));

vi.mock("../shared/brief-illustrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/brief-illustrations")>();
  return {
    ...actual,
    planBriefVisuals: (...args: unknown[]) => planBriefVisualsMock(...args),
  };
});

vi.mock("../shared/magazine-art", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shared/magazine-art")>();
  return {
    ...actual,
    generateNanoBananaArtwork: (...args: unknown[]) =>
      generateNanoBananaArtworkMock(...args),
  };
});

const modules = import.meta.glob("./**/*.ts");

const issuer = "https://clerk.example.com";
const subject = "brief_reader";
const userId = `${issuer}|${subject}`;
const T0 = Date.parse("2026-11-15T10:00:00Z");
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  planBriefMock.mockReset();
  writeResearchArticleMock.mockReset();
  planBriefVisualsMock.mockReset();
  generateNanoBananaArtworkMock.mockReset();
  vi.stubEnv("EXA_API_KEY", "exa-test-key");
  vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("runForUser passes recentRuns, topics, learned/muted topics, and supportArticles through planBrief and writeResearchArticle", async () => {
  const t = convexTest(schema, modules);
  const user = t.withIdentity({ issuer, subject, tokenIdentifier: userId });

  const { articleA, articleB, articleC } = await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["Databases", "SQLite"],
      enabled: true,
      briefsEnabled: true,
      nextRunAt: null,
    });
    await ctx.db.insert("researchRuns", {
      userId,
      from: T0 - 48 * HOUR,
      to: T0 - 24 * HOUR,
      status: "done",
      subject: "Postgres vacuum tuning",
    });
    const a = await ctx.db.insert("articles", {
      userId,
      url: "https://blog.example.com/sqlite-wal",
      title: "SQLite WAL checkpoints under load",
      source: "Example Engineering",
      excerpt: "How WAL checkpointing behaves under write spikes.",
      bodyHtml: "<p>WAL details</p>",
      wordCount: 900,
      origin: "saved",
    });
    const b = await ctx.db.insert("articles", {
      userId,
      url: "https://db.example.org/litestream-v2",
      title: "Streaming SQLite backups with Litestream",
      source: "DB Weekly",
      excerpt: "Continuous replication patterns for embedded databases.",
      bodyHtml: "<p>Replication details</p>",
      wordCount: 800,
      origin: "saved",
    });
    const c = await ctx.db.insert("articles", {
      userId,
      url: "https://other.example.net/unrelated-css",
      title: "CSS anchor positioning",
      bodyHtml: "<p>CSS</p>",
      wordCount: 400,
      origin: "saved",
    });
    for (const articleId of [a, b, c]) {
      await ctx.db.insert("signals", {
        userId,
        articleId,
        windowStart: T0 - 2 * HOUR,
        saved: true,
        opens: 1,
        dwellMs: 60_000,
        maxProgress: 90,
        updatedAt: T0 - HOUR,
      });
    }
    await ctx.db.insert("activity", {
      userId,
      windowStart: T0,
      researchFrom: T0 - 12 * HOUR,
      researchDueAt: T0 + 24 * HOUR,
      claimedAt: T0,
      idle: false,
      attempts: 0,
    });
    return { articleA: a, articleB: b, articleC: c };
  });

  planBriefMock.mockResolvedValue({
    subject: "Production SQLite write concurrency and replication",
    domain: "databases",
    editorialAngle: "Why WAL checkpoint pressure changes replication trade-offs.",
    slot: "deepening",
    format: "debate_map",
    supportIds: [articleA, articleB],
  });

  writeResearchArticleMock.mockResolvedValue({
    title: "Production SQLite beyond single-node myths",
    body: "## Write bottlenecks\n\nDetailed synthesis with [SQLite docs](https://sqlite.org/wal.html).",
    excerpt: "How WAL mode and streaming replication work in production.",
    wordCount: 450,
  });

  await t.action(internal.researchAction.runForUser, {
    userId,
    from: T0 - 12 * HOUR,
    to: T0,
  });

  expect(planBriefMock).toHaveBeenCalledTimes(1);
  expect(planBriefMock).toHaveBeenCalledWith(
    expect.objectContaining({
      apiKey: "openai-test-key",
      now: T0,
      recentSubjects: ["Postgres vacuum tuning"],
      manualTopics: ["Databases", "SQLite"],
      learnedTopics: [],
      mutedTopics: [],
      signals: expect.arrayContaining([
        expect.objectContaining({ articleId: articleA }),
        expect.objectContaining({ articleId: articleB }),
        expect.objectContaining({ articleId: articleC }),
      ]),
    }),
  );

  expect(writeResearchArticleMock).toHaveBeenCalledTimes(1);
  expect(writeResearchArticleMock).toHaveBeenCalledWith({
    apiKey: "exa-test-key",
    subject: "Production SQLite write concurrency and replication",
    editorialAngle: "Why WAL checkpoint pressure changes replication trade-offs.",
    slot: "deepening",
    format: "debate_map",
    topics: ["Databases", "SQLite"],
    recentSubjects: ["Postgres vacuum tuning"],
    supportArticles: expect.arrayContaining([
      {
        title: "SQLite WAL checkpoints under load",
        url: "https://blog.example.com/sqlite-wal",
        source: "Example Engineering",
        excerpt: "How WAL checkpointing behaves under write spikes.",
      },
      {
        title: "Streaming SQLite backups with Litestream",
        url: "https://db.example.org/litestream-v2",
        source: "DB Weekly",
        excerpt: "Continuous replication patterns for embedded databases.",
      },
    ]),
  });
  expect(
    writeResearchArticleMock.mock.calls[0][0].supportArticles,
  ).toHaveLength(2);

  const briefs = await user.query(api.articles.listBriefs, {});
  expect(briefs).toHaveLength(1);
  expect(briefs[0].title).toBe("Production SQLite beyond single-node myths");
  expect(briefs[0].slot).toBe("deepening");
  expect(briefs[0].format).toBe("debate_map");
  expect(briefs[0].domain).toBe("databases");

  const provenance = await user.query(api.research.briefProvenance, {
    articleId: briefs[0]._id,
  });
  expect(provenance).toEqual({
    subject: "Production SQLite write concurrency and replication",
    domain: "databases",
    slot: "deepening",
    format: "debate_map",
    supportArticles: expect.arrayContaining([
      {
        _id: articleA,
        title: "SQLite WAL checkpoints under load",
        url: "https://blog.example.com/sqlite-wal",
        source: "Example Engineering",
        wordCount: 900,
      },
      {
        _id: articleB,
        title: "Streaming SQLite backups with Litestream",
        url: "https://db.example.org/litestream-v2",
        source: "DB Weekly",
        wordCount: 800,
      },
    ]),
  });
  expect(provenance?.supportArticles).toHaveLength(2);
});

test("runForUser skips cleanly when briefs are disabled", async () => {
  const t = convexTest(schema, modules);

  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["AI"],
      enabled: true,
      briefsEnabled: false,
      nextRunAt: null,
    });
    for (let i = 0; i < 3; i += 1) {
      const articleId = await ctx.db.insert("articles", {
        userId,
        url: `https://example.com/a-${i}`,
        title: `Article ${i}`,
        bodyHtml: "<p>Body</p>",
        wordCount: 500,
        origin: "saved",
      });
      await ctx.db.insert("signals", {
        userId,
        articleId,
        windowStart: T0 - HOUR,
        saved: true,
        opens: 1,
        dwellMs: 10_000,
        maxProgress: 80,
        updatedAt: T0 - 1000,
      });
    }
    await ctx.db.insert("activity", {
      userId,
      windowStart: T0,
      researchFrom: T0 - 12 * HOUR,
      researchDueAt: T0 + 24 * HOUR,
      claimedAt: T0,
      idle: false,
      attempts: 0,
    });
  });

  await t.action(internal.researchAction.runForUser, {
    userId,
    from: T0 - 12 * HOUR,
    to: T0,
  });

  expect(planBriefMock).not.toHaveBeenCalled();
  expect(writeResearchArticleMock).not.toHaveBeenCalled();

  const runs = await t.run(async (ctx) =>
    ctx.db
      .query("researchRuns")
      .withIndex("by_user_and_status", (q) =>
        q.eq("userId", userId).eq("status", "skipped"),
      )
      .take(5),
  );
  expect(runs).toHaveLength(1);
});

test("runForUser returns null without mutating when claim is stale", async () => {
  const t = convexTest(schema, modules);

  await t.run(async (ctx) => {
    await ctx.db.insert("activity", {
      userId,
      windowStart: T0,
      researchFrom: T0 - 12 * HOUR,
      researchDueAt: T0 + 24 * HOUR,
      claimedAt: T0 + 1,
      idle: false,
      attempts: 0,
    });
  });

  const result = await t.action(internal.researchAction.runForUser, {
    userId,
    from: T0 - 12 * HOUR,
    to: T0,
  });
  expect(result).toBeNull();
  expect(planBriefMock).not.toHaveBeenCalled();

  const runs = await t.run(async (ctx) => ctx.db.query("researchRuns").take(5));
  expect(runs).toHaveLength(0);
});

test("runForUser can run a topic_radar brief when signals are sparse but topics exist", async () => {
  const t = convexTest(schema, modules);
  const user = t.withIdentity({ issuer, subject, tokenIdentifier: userId });

  await t.run(async (ctx) => {
    await ctx.db.insert("preferences", {
      userId,
      topics: ["Compilers", "Distributed systems"],
      enabled: true,
      briefsEnabled: true,
      nextRunAt: null,
    });
    await ctx.db.insert("activity", {
      userId,
      windowStart: T0,
      researchFrom: T0 - 24 * HOUR,
      researchDueAt: T0 + 10 * HOUR,
      claimedAt: T0,
      idle: false,
      attempts: 0,
    });
  });

  planBriefMock.mockResolvedValue({
    subject: "Recent LLVM compile-time optimization shifts",
    domain: "compilers",
    slot: "topic_radar",
    format: "state_of_play",
    supportIds: [],
  });

  writeResearchArticleMock.mockResolvedValue({
    title: "What changed in LLVM compile times this quarter",
    body: "## Compile times\n\nNumbers from [LLVM](https://llvm.org/blog).",
    excerpt: "New benchmarks from recent LLVM releases.",
    wordCount: 380,
  });

  await t.action(internal.researchAction.runForUser, {
    userId,
    from: T0 - 24 * HOUR,
    to: T0,
  });

  expect(planBriefMock).toHaveBeenCalledTimes(1);
  expect(writeResearchArticleMock).toHaveBeenCalledWith(
    expect.objectContaining({
      slot: "topic_radar",
      format: "state_of_play",
      supportArticles: [],
    }),
  );

  const recent = await user.query(api.articles.recentBriefs, { limit: 3 });
  expect(recent).toHaveLength(1);
  expect(recent[0].slot).toBe("topic_radar");
  expect(recent[0].format).toBe("state_of_play");

  const scheduled = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").take(10),
  );
  expect(
    scheduled.some((job) => job.name.includes("illustrateBrief")),
  ).toBe(true);
});

test("illustrateBrief stores 16:9 intro lithograph, vector flow diagram, and explanatory plate and resolves URLs on read", async () => {
  vi.stubEnv("GEMINI_API_KEY", "gemini-test-key");
  const t = convexTest(schema, modules);
  const user = t.withIdentity({ issuer, subject, tokenIdentifier: userId });

  const articleId = await t.run(async (ctx) => {
    const id = await ctx.db.insert("articles", {
      userId,
      url: "urn:reader:brief:2026-11-15-1000",
      title: "Why WAL Checkpoints Stall Under Burst Writes",
      source: "Brief",
      publishedAt: T0,
      excerpt: "Long-lived readers pin older WAL frames.",
      bodyHtml: [
        "Every busy SQLite deployment hits the same quiet cliff.",
        "",
        "## Inside the WAL ring",
        "",
        "Writers append sequentially while checkpoints wait on readers.",
        "",
        "## Streaming replication trade-offs",
        "",
        "Litestream ships WAL frames asynchronously.",
        "",
        "## Sources",
        "",
        "- [SQLite](https://sqlite.org/wal.html)",
      ].join("\n"),
      wordCount: 42,
      origin: "brief",
    });
    await ctx.db.insert("researchRuns", {
      userId,
      from: T0 - HOUR,
      to: T0,
      status: "done",
      subject: "SQLite WAL concurrency",
      format: "deep_dive",
      articleId: id,
    });
    return id;
  });

  planBriefVisualsMock.mockResolvedValue({
    accent: "slate",
    intro: {
      visualBrief: "Stone sluice gate holding back layered archival ink rings.",
      alt: "Editorial ink lithograph of layered rings behind a sluice gate.",
    },
    explainers: [
      {
        kind: "graphic",
        afterHeading: "Inside the WAL ring",
        graphic: {
          kind: "flow",
          title: "How checkpoints stall",
          steps: [
            { stage: "Append", detail: "Writes land in the WAL file.", arrowLabel: "grows" },
            { stage: "Pin", detail: "A slow reader holds an older frame.", arrowLabel: "blocks" },
            { stage: "Stall", detail: "Truncation waits until the reader finishes." },
          ],
        },
      },
      {
        kind: "plate",
        afterHeading: "Streaming replication trade-offs",
        title: "Async frame shipping vs quorum writes",
        caption: "Single-writer log shipping avoids write-path coordination latency.",
        alt: "Diagrammatic lithograph contrasting async log shipping and quorum writes.",
        visualBrief: "Paired ink cutaway contrasting a single river channel and a three-gate lock.",
      },
    ],
  });

  const fakePng = new Uint8Array([137, 80, 78, 71]);
  generateNanoBananaArtworkMock
    .mockResolvedValueOnce({
      bytes: fakePng,
      base64: Buffer.from(fakePng).toString("base64"),
      mimeType: "image/png",
      model: "gemini-2.5-flash-image",
    })
    .mockResolvedValueOnce({
      bytes: fakePng,
      base64: Buffer.from(fakePng).toString("base64"),
      mimeType: "image/png",
      model: "gemini-2.5-flash-image",
    });

  await t.action(internal.researchAction.illustrateBrief, {
    userId,
    articleId,
  });

  expect(generateNanoBananaArtworkMock).toHaveBeenCalledTimes(2);
  expect(generateNanoBananaArtworkMock.mock.calls[0]?.[0]).toMatchObject({
    apiKey: "gemini-test-key",
    aspectRatio: "16:9",
  });
  expect(generateNanoBananaArtworkMock.mock.calls[1]?.[0]).toMatchObject({
    apiKey: "gemini-test-key",
    aspectRatio: "16:9",
    referenceImage: expect.objectContaining({ mimeType: "image/png" }),
  });

  const detail = await user.query(api.articles.get, { id: articleId });
  expect(detail?.imageUrl).toBeTruthy();
  expect(detail?.introArtAlt).toBe(
    "Editorial ink lithograph of layered rings behind a sluice gate.",
  );
  expect(detail?.briefAccent).toBe("slate");
  expect(detail?.briefVisuals).toHaveLength(2);
  expect(detail?.briefVisuals?.[0]).toMatchObject({
    kind: "graphic",
    afterHeading: "Inside the WAL ring",
    graphic: expect.objectContaining({ kind: "flow", title: "How checkpoints stall" }),
  });
  expect(detail?.briefVisuals?.[1]).toMatchObject({
    kind: "plate",
    afterHeading: "Streaming replication trade-offs",
    title: "Async frame shipping vs quorum writes",
  });
  if (detail?.briefVisuals?.[1]?.kind === "plate") {
    expect(detail.briefVisuals[1].imageUrl).toBeTruthy();
  }

  // Feed summaries expose the intro illustration URL as imageUrl.
  const briefs = await user.query(api.articles.listBriefs, {});
  expect(briefs[0]?.imageUrl).toBe(detail?.imageUrl);
});

test("illustrateBrief still saves vector diagrams when GEMINI_API_KEY is missing", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const t = convexTest(schema, modules);
  const user = t.withIdentity({ issuer, subject, tokenIdentifier: userId });

  const articleId = await t.run(async (ctx) =>
    ctx.db.insert("articles", {
      userId,
      url: "urn:reader:brief:2026-11-15-2000",
      title: "Compiler Pipeline Trade-offs",
      source: "Brief",
      publishedAt: T0,
      bodyHtml: "## Frontend vs backend\n\nTwo competing camps.",
      wordCount: 10,
      origin: "brief",
    }),
  );

  planBriefVisualsMock.mockResolvedValue({
    accent: "moss",
    intro: {
      visualBrief: "Editorial lithograph of interlocking brass gears.",
      alt: "Lithograph of interlocking gears.",
    },
    explainers: [
      {
        kind: "graphic",
        afterHeading: "Frontend vs backend",
        graphic: {
          kind: "comparison",
          title: "IR design trade-offs",
          leftLabel: "High-level IR",
          rightLabel: "Low-level IR",
          rows: [
            { dimension: "Compile speed", left: "Faster early passes", right: "Heavier lowering" },
            { dimension: "Peak codegen", left: "Limited target tuning", right: "Stronger vectorization" },
          ],
        },
      },
      {
        kind: "plate",
        afterHeading: "Frontend vs backend",
        title: "Skipped without Gemini key",
        caption: "Should not crash when image key is absent.",
        alt: "Skipped plate.",
        visualBrief: "Skipped plate brief.",
      },
    ],
  });

  await t.action(internal.researchAction.illustrateBrief, {
    userId,
    articleId,
  });

  expect(generateNanoBananaArtworkMock).not.toHaveBeenCalled();

  const detail = await user.query(api.articles.get, { id: articleId });
  expect(detail?.imageUrl).toBeUndefined();
  expect(detail?.briefAccent).toBe("moss");
  expect(detail?.briefVisuals).toHaveLength(1);
  expect(detail?.briefVisuals?.[0]?.kind).toBe("graphic");
});

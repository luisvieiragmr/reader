/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const inferSubjectMock = vi.fn();
const writeResearchArticleMock = vi.fn();

vi.mock("../shared/research-infer", () => ({
  inferSubject: (...args: unknown[]) => inferSubjectMock(...args),
}));

vi.mock("../shared/research-search", () => ({
  writeResearchArticle: (...args: unknown[]) => writeResearchArticleMock(...args),
}));

const modules = import.meta.glob("./**/*.ts");

const issuer = "https://clerk.example.com";
const subject = "brief_reader";
const userId = `${issuer}|${subject}`;
const T0 = Date.parse("2026-11-15T10:00:00Z");
const HOUR = 60 * 60 * 1000;

beforeEach(() => {
  inferSubjectMock.mockReset();
  writeResearchArticleMock.mockReset();
  vi.stubEnv("EXA_API_KEY", "exa-test-key");
  vi.stubEnv("OPENAI_API_KEY", "openai-test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test("runForUser passes recentSubjects, topics, and supportArticles through inferSubject and writeResearchArticle", async () => {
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

  inferSubjectMock.mockResolvedValue({
    subject: "Production SQLite write concurrency and replication",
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

  expect(inferSubjectMock).toHaveBeenCalledTimes(1);
  expect(inferSubjectMock).toHaveBeenCalledWith(
    expect.objectContaining({
      apiKey: "openai-test-key",
      recentSubjects: ["Postgres vacuum tuning"],
      topics: ["Databases", "SQLite"],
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

  const provenance = await user.query(api.research.briefProvenance, {
    articleId: briefs[0]._id,
  });
  expect(provenance).toEqual({
    subject: "Production SQLite write concurrency and replication",
    supportArticles: expect.arrayContaining([
      {
        _id: articleA,
        title: "SQLite WAL checkpoints under load",
        url: "https://blog.example.com/sqlite-wal",
        source: "Example Engineering",
      },
      {
        _id: articleB,
        title: "Streaming SQLite backups with Litestream",
        url: "https://db.example.org/litestream-v2",
        source: "DB Weekly",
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

  expect(inferSubjectMock).not.toHaveBeenCalled();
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
  expect(inferSubjectMock).not.toHaveBeenCalled();

  const runs = await t.run(async (ctx) => ctx.db.query("researchRuns").take(5));
  expect(runs).toHaveLength(0);
});

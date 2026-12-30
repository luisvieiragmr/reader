/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { upsertArticle } from "./articles";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const HOUR = 60 * 60 * 1000;
const INTERVAL = 10 * HOUR;
const DAY = 24 * HOUR;
const T0 = Date.parse("2026-11-13T10:00:00Z");
const issuer = "https://clerk.example.com";
const userId = `${issuer}|reader`;

const brief = {
  title: "Agents reach the runtime",
  body: "Body with [a source](https://example.com/a).",
  excerpt: "Body with a source.",
  wordCount: 5,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const t = convexTest(schema, modules);
  const user = t.withIdentity({ issuer, subject: "reader", tokenIdentifier: userId });
  return { t, user };
}

type TestConvex = ReturnType<typeof setup>["t"];

function saved(n: number) {
  return {
    url: `https://example.com/${n}`,
    title: `Article ${n}`,
    bodyHtml: "<p>Hi</p>",
    wordCount: 800,
  };
}

async function insertArticle(
  t: TestConvex,
  n: number,
  origin: "found" | "brief",
) {
  return await t.run(async (ctx) => {
    return await ctx.db.insert("articles", { userId, ...saved(n), origin });
  });
}

async function activity(t: TestConvex) {
  return await t.run(async (ctx) => {
    return await ctx.db
      .query("activity")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
  });
}

async function signals(t: TestConvex) {
  return await t.run(async (ctx) => ctx.db.query("signals").take(50));
}

async function claim(t: TestConvex, at: number) {
  vi.setSystemTime(at);
  await t.mutation(internal.research.claimDue, {});
  const scheduled = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").take(10),
  );
  const runs = scheduled.filter((job) => job.name.includes("researchAction"));
  const run = runs.at(-1);
  expect(run).toBeDefined();
  return run?.args[0] as { userId: string; from: number; to: number };
}

/** convex-test can move its clock by a millisecond between calls. */
function near(value: number) {
  return expect.closeTo(value, -2);
}

test("saves and reads land in one window and arm a brief a day later", async () => {
  const { t, user } = setup();
  const savedId = await user.mutation(api.articles.save, saved(1));
  const foundId = await insertArticle(t, 2, "found");

  vi.setSystemTime(T0 + HOUR);
  await user.mutation(api.engagement.record, {
    articleId: foundId,
    opened: true,
    dwellMs: 30_000,
    maxProgress: 60,
  });
  await user.mutation(api.engagement.record, {
    articleId: foundId,
    opened: false,
    dwellMs: 5_000,
    maxProgress: 95,
  });

  expect(await activity(t)).toMatchObject({
    windowStart: T0,
    researchFrom: T0,
    researchDueAt: T0 + INTERVAL,
    idle: false,
  });
  const rows = await signals(t);
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.articleId === savedId)).toMatchObject({
    saved: true,
    windowStart: T0,
  });
  expect(rows.find((row) => row.articleId === foundId)).toMatchObject({
    saved: false,
    opens: 1,
    dwellMs: 35_000,
    maxProgress: 95,
    windowStart: T0,
  });
});

test("reading a brief records engagement but no signal", async () => {
  const { t, user } = setup();
  const briefId = await insertArticle(t, 1, "brief");
  await user.mutation(api.engagement.record, {
    articleId: briefId,
    opened: true,
    dwellMs: 600_000,
    maxProgress: 100,
  });
  expect(await t.run(async (ctx) => ctx.db.query("engagement").take(5))).toHaveLength(1);
  expect(await signals(t)).toEqual([]);
  expect(await activity(t)).toBeNull();
});

test("a claim reads only the windows before it", async () => {
  const { t, user } = setup();
  const savedId = await user.mutation(api.articles.save, saved(1));
  const finishedId = await insertArticle(t, 2, "found");
  const laterId = await insertArticle(t, 3, "found");
  await user.mutation(api.engagement.record, {
    articleId: finishedId,
    opened: true,
    dwellMs: 120_000,
    maxProgress: 100,
  });

  const claimedAt = T0 + INTERVAL + 30 * 60_000;
  const run = await claim(t, claimedAt);
  expect(run).toEqual({ userId, from: T0, to: claimedAt });
  expect(await activity(t)).toMatchObject({
    windowStart: claimedAt,
    researchDueAt: claimedAt + INTERVAL,
    claimedAt,
  });

  vi.setSystemTime(claimedAt + 60_000);
  await user.mutation(api.engagement.record, {
    articleId: laterId,
    opened: true,
    dwellMs: 120_000,
    maxProgress: 100,
  });

  const prepared = await t.query(internal.research.prepare, run);
  expect(prepared?.map((signal) => [signal.articleId, signal.kind])).toEqual([
    [savedId, "save"],
    [finishedId, "finish"],
  ]);
  expect(await t.query(internal.research.prepare, { ...run, to: 1 })).toBeNull();
});

test("a written brief stays out of Saved and consumes only its supportIds so other threads survive", async () => {
  const { t, user } = setup();
  const usedId = await user.mutation(api.articles.save, saved(1));
  const survivingId = await user.mutation(api.articles.save, saved(99));
  const claimedAt = T0 + INTERVAL;
  const run = await claim(t, claimedAt);
  vi.setSystemTime(claimedAt + 60_000);
  const nextId = await user.mutation(api.articles.save, saved(2));

  const briefId = await t.mutation(internal.research.complete, {
    ...run,
    status: "done",
    subject: "AI agents in application development",
    domain: "ai-agents",
    slot: "deepening",
    format: "deep_dive",
    supportIds: [usedId],
    article: brief,
  });
  expect(briefId).not.toBeNull();
  const stored = await user.query(api.articles.get, {
    id: briefId as Id<"articles">,
  });
  expect(stored).toMatchObject({
    origin: "brief",
    url: `urn:reader:brief:2026-11-13-${claimedAt}`,
    source: "Brief",
    bodyHtml: brief.body,
  });
  expect((await user.query(api.articles.list, {})).map((row) => row.title)).toEqual([
    "Article 2",
    "Article 99",
    "Article 1",
  ]);
  expect((await user.query(api.articles.latestBrief, {}))?._id).toBe(briefId);
  expect(await activity(t)).toMatchObject({
    researchFrom: T0,
    claimedAt: null,
    attempts: 0,
  });

  // usedId is marked consumed, while survivingId and nextId remain active for the next brief!
  const allSignals = await signals(t);
  expect(allSignals.find((row) => row.articleId === usedId)?.consumedAt).toBe(
    claimedAt,
  );
  expect(
    allSignals.find((row) => row.articleId === survivingId)?.consumedAt,
  ).toBeUndefined();
  expect(
    allSignals.find((row) => row.articleId === nextId)?.consumedAt,
  ).toBeUndefined();

  // On the next claim, only survivingId and nextId appear in prepared signals.
  const nextRun = await claim(t, claimedAt + INTERVAL);
  const nextPrepared = await t.query(internal.research.prepare, nextRun);
  expect(nextPrepared?.map((s) => s.articleId).sort()).toEqual(
    [survivingId, nextId].sort(),
  );

  await t.run(async (ctx) => {
    const fields = {
      url: `urn:reader:brief:2026-11-13-${claimedAt}`,
      ...brief,
      bodyHtml: brief.body,
    };
    await upsertArticle(ctx, userId, fields, "brief");
    await upsertArticle(ctx, userId, fields, "found");
  });
  expect(
    (await user.query(api.articles.get, { id: briefId as Id<"articles"> }))?.origin,
  ).toBe("brief");
  expect(
    await t.mutation(internal.research.complete, {
      ...run,
      status: "done",
      subject: "Again",
      article: brief,
    }),
  ).toBeNull();
});

test("a failed run retries in an hour, then waits the research interval", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  const claimedAt = T0 + INTERVAL;
  const run = await claim(t, claimedAt);

  await t.mutation(internal.research.fail, { ...run, error: "Exa timed out" });
  const retry = await activity(t);
  expect(retry).toMatchObject({
    attempts: 1,
    claimedAt: null,
    researchDueAt: near(claimedAt + HOUR),
    researchFrom: T0,
  });
  await t.mutation(internal.research.fail, { ...run, error: "late duplicate" });
  expect((await activity(t))?.attempts).toBe(1);

  await t.run(async (ctx) => {
    await ctx.db.patch("activity", retry!._id, { attempts: 2 });
  });
  const retriedAt = claimedAt + 2 * HOUR;
  const second = await claim(t, retriedAt);
  expect(second).toEqual({ userId, from: T0, to: retriedAt });
  await t.mutation(internal.research.fail, { ...second, error: "Exa timed out" });
  expect(await activity(t)).toMatchObject({
    attempts: 0,
    researchDueAt: near(retriedAt + INTERVAL),
    researchFrom: T0,
  });
  const runs = await t.run(async (ctx) => ctx.db.query("researchRuns").take(5));
  expect(runs.map((row) => row.status)).toEqual(["failed", "failed"]);
});

test("a skipped run goes idle and wakes immediately when 2+ distinct articles exist in lookback", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  const claimedAt = T0 + DAY;
  const run = await claim(t, claimedAt);

  await t.mutation(internal.research.complete, { ...run, status: "skipped" });
  expect(await activity(t)).toMatchObject({
    idle: true,
    claimedAt: null,
    researchFrom: T0,
  });

  const wakeAt = claimedAt + 3 * DAY;
  vi.setSystemTime(wakeAt);
  await t.mutation(internal.research.claimDue, {});
  expect(await activity(t)).toMatchObject({ idle: true, windowStart: claimedAt });

  // Saving a 2nd distinct article while saved(1) is still within the 7d lookback arms immediately.
  await user.mutation(api.articles.save, saved(2));
  expect(await activity(t)).toMatchObject({
    idle: false,
    researchDueAt: near(wakeAt),
    researchFrom: T0,
  });
});

test("an idle user with fewer than 2 distinct recent articles waits the research interval on wakeup", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  const claimedAt = T0 + INTERVAL;
  const run = await claim(t, claimedAt);
  await t.mutation(internal.research.complete, { ...run, status: "skipped" });

  // 16 days later, saved(1) is outside the 14d lookback; saving saved(2) gives only 1 recent article.
  const wakeAt = claimedAt + 16 * DAY;
  vi.setSystemTime(wakeAt);
  await user.mutation(api.articles.save, saved(2));
  expect(await activity(t)).toMatchObject({
    idle: false,
    researchDueAt: near(wakeAt + INTERVAL),
  });
});

test("an idle user opening a 2nd article at 0% progress waits the research interval instead of looping immediately", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  const found2 = await insertArticle(t, 2, "found");
  const found3 = await insertArticle(t, 3, "found");
  const claimedAt = T0 + INTERVAL;
  const run = await claim(t, claimedAt);
  await t.mutation(internal.research.complete, { ...run, status: "skipped" });

  // Bare open (0% progress) does not qualify in rankSignals, so it must NOT arm immediately.
  const openAt = claimedAt + DAY;
  vi.setSystemTime(openAt);
  await user.mutation(api.engagement.record, {
    articleId: found2,
    opened: true,
    dwellMs: 0,
    maxProgress: 0,
  });
  expect(await activity(t)).toMatchObject({
    idle: false,
    researchDueAt: near(openAt + INTERVAL),
  });

  // Return to idle, then record a qualified read (>=10% progress) -> wakes immediately!
  await t.run(async (ctx) => {
    const act = await ctx.db
      .query("activity")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    await ctx.db.patch("activity", act!._id, { idle: true });
  });
  const readAt = openAt + HOUR;
  vi.setSystemTime(readAt);
  await user.mutation(api.engagement.record, {
    articleId: found3,
    opened: true,
    dwellMs: 5_000,
    maxProgress: 25,
  });
  expect(await activity(t)).toMatchObject({
    idle: false,
    researchDueAt: near(readAt),
  });
});

test("two briefs written on the same UTC day have unique URLs and never overwrite each other", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  await user.mutation(api.articles.save, saved(2));

  const firstAt = T0 + DAY;
  const firstRun = await claim(t, firstAt);
  const firstId = await t.mutation(internal.research.complete, {
    ...firstRun,
    status: "done",
    subject: "First morning brief",
    supportIds: [],
    article: { ...brief, title: "Morning Brief" },
  });

  vi.setSystemTime(firstAt + HOUR);
  await user.mutation(api.articles.save, saved(3));
  await user.mutation(api.articles.save, saved(4));
  await t.run(async (ctx) => {
    const act = await ctx.db
      .query("activity")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    await ctx.db.patch("activity", act!._id, { researchDueAt: firstAt + 2 * HOUR });
  });

  const secondAt = firstAt + 2 * HOUR;
  const secondRun = await claim(t, secondAt);
  const secondId = await t.mutation(internal.research.complete, {
    ...secondRun,
    status: "done",
    subject: "Second afternoon brief",
    supportIds: [],
    article: { ...brief, title: "Afternoon Brief" },
  });

  expect(firstId).not.toBe(secondId);
  const briefs = await user.query(api.articles.listBriefs, {});
  expect(briefs.map((b) => b.title)).toEqual(["Afternoon Brief", "Morning Brief"]);
  expect(briefs[0]?.url).not.toBe(briefs[1]?.url);
});

test("respects briefsEnabled / enabled preferences while preserving default when no preferences row exists", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  await user.mutation(api.articles.save, saved(2));

  // Turn discovery/briefs off via settings.
  await user.mutation(api.settings.save, {
    topics: ["AI"],
    enabled: false,
    urls: [],
  });

  vi.setSystemTime(T0 + DAY);
  await t.mutation(internal.research.claimDue, {});
  const scheduledAfterDisabled = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").take(10),
  );
  expect(
    scheduledAfterDisabled.filter((job) => job.name.includes("researchAction")),
  ).toHaveLength(0);
  expect(await activity(t)).toMatchObject({ idle: true, claimedAt: null });

  // Turning briefsEnabled: true while enabled: false allows briefs!
  await user.mutation(api.settings.save, {
    topics: ["AI"],
    enabled: false,
    briefsEnabled: true,
    urls: [],
  });
  await user.mutation(api.articles.save, saved(3));
  const run = await claim(t, T0 + DAY + HOUR);
  const ctxEnabled = await t.query(internal.research.prepareContext, run);
  expect(ctxEnabled?.disabled).toBe(false);
  expect(ctxEnabled?.topics).toEqual(["AI"]);

  // Disabling briefsEnabled mid-flight causes prepare -> [] and prepareContext -> disabled: true.
  await user.mutation(api.settings.save, {
    topics: ["AI"],
    enabled: true,
    briefsEnabled: false,
    urls: [],
  });
  expect(await t.query(internal.research.prepare, run)).toEqual([]);
  expect(await t.query(internal.research.prepareContext, run)).toEqual({
    signals: [],
    recentSubjects: [],
    recentRuns: [],
    topics: ["AI"],
    learnedTopics: [],
    mutedTopics: [],
    canRunTopicRadar: false,
    disabled: true,
  });
});

test("prepareContext returns enriched signals, last 10 done subjects, and user topics", async () => {
  const { t, user } = setup();
  await user.mutation(api.settings.save, {
    topics: ["Compilers", "Rust"],
    enabled: true,
    urls: [],
  });
  const savedId = await user.mutation(api.articles.save, {
    ...saved(1),
    source: "lobste.rs",
    excerpt: "Deep dive on SSA",
  });
  const foundId = await insertArticle(t, 2, "found");
  await user.mutation(api.engagement.record, {
    articleId: foundId,
    opened: true,
    dwellMs: 120_000,
    maxProgress: 100,
  });

  // Insert 12 done runs plus skipped/failed runs to verify only last 10 done subjects return.
  await t.run(async (ctx) => {
    for (let i = 1; i <= 12; i += 1) {
      await ctx.db.insert("researchRuns", {
        userId,
        from: T0 - i * DAY,
        to: T0 - (i - 1) * DAY,
        status: "done",
        subject: `Subject ${i}`,
      });
    }
    await ctx.db.insert("researchRuns", {
      userId,
      from: T0,
      to: T0 + 1,
      status: "skipped",
    });
    await ctx.db.insert("researchRuns", {
      userId,
      from: T0,
      to: T0 + 2,
      status: "failed",
      error: "boom",
    });
  });

  const run = await claim(t, T0 + DAY);
  const context = await t.query(internal.research.prepareContext, run);
  expect(context).not.toBeNull();
  expect(context?.disabled).toBe(false);
  expect(context?.topics).toEqual(["Compilers", "Rust"]);
  expect(context?.recentSubjects).toHaveLength(10);
  expect(context?.recentSubjects[0]).toBe("Subject 12");
  expect(context?.recentSubjects[9]).toBe("Subject 3");
  expect(context?.signals).toMatchObject([
    {
      articleId: savedId,
      title: "Article 1",
      url: "https://example.com/1",
      source: "lobste.rs",
      excerpt: "Deep dive on SSA",
      kind: "save",
    },
    {
      articleId: foundId,
      title: "Article 2",
      url: "https://example.com/2",
      kind: "finish",
    },
  ]);
  expect(await t.query(internal.research.prepareContext, { ...run, to: 1 })).toBeNull();
});

test("briefProvenance returns hydrated support articles for owner and refuses others", async () => {
  const { t, user } = setup();
  const other = t.withIdentity({
    issuer,
    subject: "other",
    tokenIdentifier: `${issuer}|other`,
  });
  const supportA = await user.mutation(api.articles.save, {
    ...saved(1),
    author: "Simon Willison",
    source: "simonwillison.net",
    imageUrl: "https://simonwillison.net/cover.png",
    publishedAt: T0 - DAY,
  });
  const supportB = await user.mutation(api.articles.save, saved(2));

  const run = await claim(t, T0 + DAY);
  const briefId = (await t.mutation(internal.research.complete, {
    ...run,
    status: "done",
    subject: "SQLite vector search in production",
    supportIds: [supportA, supportB],
    article: brief,
  })) as Id<"articles">;

  const provenance = await user.query(api.research.briefProvenance, {
    articleId: briefId,
  });
  expect(provenance).toEqual({
    subject: "SQLite vector search in production",
    supportArticles: [
      {
        _id: supportA,
        title: "Article 1",
        url: "https://example.com/1",
        author: "Simon Willison",
        source: "simonwillison.net",
        imageUrl: "https://simonwillison.net/cover.png",
        publishedAt: T0 - DAY,
        wordCount: 800,
      },
      {
        _id: supportB,
        title: "Article 2",
        url: "https://example.com/2",
        wordCount: 800,
      },
    ],
  });

  expect(
    await other.query(api.research.briefProvenance, { articleId: briefId }),
  ).toBeNull();
  expect(
    await user.query(api.research.briefProvenance, { articleId: supportA }),
  ).toBeNull();
  await expect(
    t.query(api.research.briefProvenance, { articleId: briefId }),
  ).rejects.toThrow("Not authenticated");
});

test("skipped runs clean up expired signals and cleanup schedules continuation past CLEANUP_LIMIT", async () => {
  const { t, user } = setup();
  const art1 = await user.mutation(api.articles.save, saved(1));
  const art2 = await insertArticle(t, 2, "found");

  // Insert one signal older than 14d lookback and one recent signal.
  const skippedAt = T0 + 16 * DAY;
  await t.run(async (ctx) => {
    await ctx.db.insert("signals", {
      userId,
      windowStart: skippedAt - 2 * DAY,
      articleId: art2,
      saved: false,
      opens: 1,
      dwellMs: 1000,
      maxProgress: 5,
      updatedAt: skippedAt - 2 * DAY,
    });
  });

  const run = await claim(t, skippedAt);
  await t.mutation(internal.research.complete, { ...run, status: "skipped" });

  // art1 signal at T0 (16 days old) was deleted; art2 signal (2 days old) remains.
  const remaining = await signals(t);
  expect(remaining.map((r) => r.articleId)).toEqual([art2]);

  // Test continuation scheduling when > 500 signals need cleanup.
  await t.run(async (ctx) => {
    for (let i = 0; i < 505; i += 1) {
      await ctx.db.insert("signals", {
        userId,
        windowStart: i,
        articleId: art1,
        saved: true,
        opens: 0,
        dwellMs: 0,
        maxProgress: 0,
        updatedAt: i,
      });
    }
  });
  const deletedFirstBatch = await t.mutation(
    internal.research.cleanupSignalsBefore,
    { userId, before: 1000 },
  );
  expect(deletedFirstBatch).toBe(500);

  const scheduled = await t.run(async (ctx) =>
    ctx.db.system.query("_scheduled_functions").take(20),
  );
  const continuations = scheduled.filter((job) =>
    job.name.includes("cleanupSignalsBefore"),
  );
  expect(continuations).toHaveLength(1);
  expect(continuations[0]?.args[0]).toEqual({ userId, before: 1000 });

  const deletedSecondBatch = await t.mutation(
    internal.research.cleanupSignalsBefore,
    { userId, before: 1000 },
  );
  expect(deletedSecondBatch).toBe(5);
});

test("setBriefFeedback hides dismissed brief from recentBriefs, penalizes learned domain, and refuses other users", async () => {
  const { t, user } = setup();
  const other = t.withIdentity({
    issuer,
    subject: "other",
    tokenIdentifier: `${issuer}|other`,
  });

  await user.mutation(api.articles.save, saved(1));
  await user.mutation(api.articles.save, saved(2));

  await t.run(async (ctx) => {
    await ctx.db.insert("learnedInterests", {
      userId,
      kind: "topic",
      key: "consumer hardware",
      label: "Consumer hardware",
      status: "active",
      score: 3.0,
      evidenceCount: 3,
      distinctDays: 2,
      lastDayKey: "2026-11-13",
      lastSeenAt: T0,
      lastUpdatedAt: T0,
      sampleArticleIds: [],
    });
  });

  const firstRun = await claim(t, T0 + INTERVAL);
  const firstId = (await t.mutation(internal.research.complete, {
    ...firstRun,
    status: "done",
    subject: "Ergonomic desk chairs and hardware trends",
    domain: "consumer-hardware",
    slot: "deepening",
    format: "field_note",
    supportIds: [],
    article: { ...brief, title: "Brief 1" },
  })) as Id<"articles">;

  const secondRun = await claim(t, T0 + 2 * INTERVAL);
  const secondId = (await t.mutation(internal.research.complete, {
    ...secondRun,
    status: "done",
    subject: "Distributed SQLite replication",
    domain: "databases",
    slot: "topic_radar",
    format: "state_of_play",
    supportIds: [],
    article: { ...brief, title: "Brief 2" },
  })) as Id<"articles">;

  expect(
    (await user.query(api.articles.recentBriefs, { limit: 3 })).map(
      (b) => b._id,
    ),
  ).toEqual([secondId, firstId]);

  await expect(
    other.mutation(api.research.setBriefFeedback, {
      articleId: firstId,
      feedback: "dismissed",
    }),
  ).rejects.toThrow("Brief not found.");

  await user.mutation(api.research.setBriefFeedback, {
    articleId: firstId,
    feedback: "helpful",
  });
  expect(
    (await user.query(api.research.briefProvenance, { articleId: firstId }))
      ?.feedback,
  ).toBe("helpful");

  await user.mutation(api.research.setBriefFeedback, {
    articleId: firstId,
    feedback: "dismissed",
  });

  // Dismissed brief is hidden from recentBriefs on Home.
  expect(
    (await user.query(api.articles.recentBriefs, { limit: 3 })).map(
      (b) => b._id,
    ),
  ).toEqual([secondId]);

  // Provenance records feedback and learned domain score was reduced.
  const provenance = await user.query(api.research.briefProvenance, {
    articleId: firstId,
  });
  expect(provenance?.feedback).toBe("dismissed");

  const learnedAfter = await t.run(async (ctx) =>
    ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_kind_and_key", (q) =>
        q.eq("userId", userId).eq("kind", "topic").eq("key", "consumer hardware"),
      )
      .unique(),
  );
  expect(learnedAfter?.score).toBeLessThan(2.0);

  // Repeating dismissed is a no-op and does not double-penalize the domain.
  await user.mutation(api.research.setBriefFeedback, {
    articleId: firstId,
    feedback: "dismissed",
  });
  const learnedAfterRepeat = await t.run(async (ctx) =>
    ctx.db
      .query("learnedInterests")
      .withIndex("by_user_and_kind_and_key", (q) =>
        q.eq("userId", userId).eq("kind", "topic").eq("key", "consumer hardware"),
      )
      .unique(),
  );
  expect(learnedAfterRepeat?.score).toBe(learnedAfter?.score);

  // Clearing feedback restores visibility on Home and removes feedback from provenance.
  await user.mutation(api.research.setBriefFeedback, {
    articleId: firstId,
    feedback: null,
  });
  expect(
    (await user.query(api.research.briefProvenance, { articleId: firstId }))
      ?.feedback,
  ).toBeUndefined();
  expect(
    (await user.query(api.articles.recentBriefs, { limit: 3 })).map(
      (b) => b._id,
    ),
  ).toEqual([secondId, firstId]);
});

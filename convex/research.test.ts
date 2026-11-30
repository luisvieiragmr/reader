/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { upsertArticle } from "./articles";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const HOUR = 60 * 60 * 1000;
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
    researchDueAt: T0 + DAY,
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

  const claimedAt = T0 + DAY + 30 * 60_000;
  const run = await claim(t, claimedAt);
  expect(run).toEqual({ userId, from: T0, to: claimedAt });
  expect(await activity(t)).toMatchObject({
    windowStart: claimedAt,
    researchDueAt: claimedAt + DAY,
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

test("a written brief stays out of Saved and closes its window", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  const claimedAt = T0 + DAY;
  const run = await claim(t, claimedAt);
  vi.setSystemTime(claimedAt + 60_000);
  const nextId = await user.mutation(api.articles.save, saved(2));

  const briefId = await t.mutation(internal.research.complete, {
    ...run,
    status: "done",
    subject: "AI agents in application development",
    supportIds: [],
    article: brief,
  });
  expect(briefId).not.toBeNull();
  const stored = await user.query(api.articles.get, {
    id: briefId as Id<"articles">,
  });
  expect(stored).toMatchObject({
    origin: "brief",
    url: "urn:reader:brief:2026-11-14",
    source: "Brief",
    bodyHtml: brief.body,
  });
  expect((await user.query(api.articles.list, {})).map((row) => row.title)).toEqual([
    "Article 2",
    "Article 1",
  ]);
  expect((await user.query(api.articles.latestBrief, {}))?._id).toBe(briefId);
  expect(await activity(t)).toMatchObject({
    researchFrom: claimedAt,
    claimedAt: null,
    attempts: 0,
  });
  expect((await signals(t)).map((row) => row.articleId)).toEqual([nextId]);

  await t.run(async (ctx) => {
    const fields = { url: "urn:reader:brief:2026-11-14", ...brief, bodyHtml: brief.body };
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

test("a failed run retries in an hour, then waits a day", async () => {
  const { t, user } = setup();
  await user.mutation(api.articles.save, saved(1));
  const claimedAt = T0 + DAY;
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
    researchDueAt: near(retriedAt + DAY),
    researchFrom: T0,
  });
  const runs = await t.run(async (ctx) => ctx.db.query("researchRuns").take(5));
  expect(runs.map((row) => row.status)).toEqual(["failed", "failed"]);
});

test("a skipped run goes idle until the next save or read", async () => {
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

  vi.setSystemTime(claimedAt + 3 * DAY);
  await t.mutation(internal.research.claimDue, {});
  expect(await activity(t)).toMatchObject({ idle: true, windowStart: claimedAt });

  await user.mutation(api.articles.save, saved(2));
  expect(await activity(t)).toMatchObject({
    idle: false,
    researchDueAt: near(claimedAt + 4 * DAY),
    researchFrom: T0,
  });
});

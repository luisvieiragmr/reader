/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const article = {
  url: "https://example.com/article",
  title: "Article",
  bodyHtml: "<p>Hi</p>",
  wordCount: 800,
};

function asUser(t: ReturnType<typeof convexTest>, subject: string) {
  return t.withIdentity({
    issuer: "https://clerk.example.com",
    subject,
    tokenIdentifier: `https://clerk.example.com|${subject}`,
  });
}

async function onlyEngagement(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => {
    const rows = await ctx.db.query("engagement").take(5);
    expect(rows).toHaveLength(1);
    return rows[0];
  });
}

test("records one engagement row for the article owner", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const id = await user.mutation(api.articles.save, article);

  await user.mutation(api.engagement.record, {
    articleId: id,
    opened: true,
    dwellMs: 1000.4,
    maxProgress: 10,
  });
  const opened = await onlyEngagement(t);
  expect(opened.openCount).toBe(1);
  expect(opened.dwellMs).toBe(1000);
  expect(opened.maxProgress).toBe(10);
  expect(opened.userId).toBe("https://clerk.example.com|user_a");
  expect(opened.firstOpenedAt).toBe(opened.lastOpenedAt);

  await user.mutation(api.engagement.record, {
    articleId: id,
    opened: false,
    dwellMs: 5000,
    maxProgress: 4,
  });
  const reading = await onlyEngagement(t);
  expect(reading.openCount).toBe(1);
  expect(reading.dwellMs).toBe(6000);
  expect(reading.maxProgress).toBe(10);
  expect(reading.firstOpenedAt).toBe(opened.firstOpenedAt);
  expect(reading.lastOpenedAt).toBe(opened.lastOpenedAt);

  await user.mutation(api.engagement.record, {
    articleId: id,
    opened: true,
    dwellMs: 0,
    maxProgress: 80,
  });
  const reread = await onlyEngagement(t);
  expect(reread.openCount).toBe(2);
  expect(reread.dwellMs).toBe(6000);
  expect(reread.maxProgress).toBe(80);
  expect(reread.firstOpenedAt).toBe(opened.firstOpenedAt);
  expect(reread.lastOpenedAt).toBeGreaterThanOrEqual(opened.lastOpenedAt);
});

test("ignores engagement for an article the caller does not own", async () => {
  const t = convexTest(schema, modules);
  const owner = asUser(t, "user_a");
  const other = asUser(t, "user_b");
  const id = await owner.mutation(api.articles.save, article);

  expect(
    await other.mutation(api.engagement.record, {
      articleId: id,
      opened: true,
      dwellMs: 20_000,
      maxProgress: 90,
    }),
  ).toBeNull();
  expect(await t.run(async (ctx) => ctx.db.query("engagement").take(5))).toEqual(
    [],
  );

  await t.run(async (ctx) => {
    await ctx.db.delete("articles", id);
  });
  expect(
    await owner.mutation(api.engagement.record, {
      articleId: id,
      opened: true,
      dwellMs: 1000,
      maxProgress: 10,
    }),
  ).toBeNull();
  expect(await t.run(async (ctx) => ctx.db.query("engagement").take(5))).toEqual(
    [],
  );
});

test("rejects anonymous calls and invalid progress", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const id = await user.mutation(api.articles.save, article);

  await expect(
    t.mutation(api.engagement.record, {
      articleId: id,
      opened: true,
      dwellMs: 1000,
      maxProgress: 10,
    }),
  ).rejects.toThrow("Not authenticated");
  await expect(
    user.mutation(api.engagement.record, {
      articleId: id,
      opened: true,
      dwellMs: -1,
      maxProgress: 10,
    }),
  ).rejects.toThrow("Invalid dwell");
  await expect(
    user.mutation(api.engagement.record, {
      articleId: id,
      opened: true,
      dwellMs: 1000,
      maxProgress: 101,
    }),
  ).rejects.toThrow("Invalid progress");
  // The public API must not accept a caller-selected owner.
  await expect(
    user.mutation(api.engagement.record, {
      articleId: id,
      opened: true,
      dwellMs: 1000,
      maxProgress: 10,
      // @ts-expect-error Deliberately invalid caller-supplied ownership.
      userId: "https://clerk.example.com|user_b",
    }),
  ).rejects.toThrow();
});

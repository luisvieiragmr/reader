/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

function asUser(t: ReturnType<typeof convexTest>, subject: string) {
  return t.withIdentity({
    issuer: "https://clerk.example.com",
    subject,
    tokenIdentifier: `https://clerk.example.com|${subject}`,
  });
}

test("stores article links once per user and hides them from other users", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const other = asUser(t, "user_b");
  const item = {
    url: "https://www.nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
    title: "The AI cost of JavaScript frameworks",
  };

  const first = await user.mutation(api.finds.store, { items: [item] });
  const second = await user.mutation(api.finds.store, { items: [item] });
  expect(first.added).toBe(1);
  expect(second.added).toBe(0);

  const mine = await user.query(api.finds.list, {});
  expect(mine).toHaveLength(1);
  expect(mine[0]?.url).toBe(
    "https://nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
  );
  expect(mine[0]?.host).toBe("nolanlawson.com");
  expect(await other.query(api.finds.list, {})).toEqual([]);
  await expect(t.query(api.finds.list, {})).rejects.toThrow("Not authenticated");
});

test("an internal rerun ignores a url that is already stored", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const item = {
    url: "https://www.nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
    title: "The AI cost of JavaScript frameworks",
  };
  await user.mutation(api.finds.store, { items: [item] });
  const existing = await t.run(async (ctx) => {
    const rows = await ctx.db.query("finds").take(5);
    return rows[0];
  });
  if (!existing) {
    throw new Error("Expected a stored find.");
  }

  const duplicate = await t.mutation(internal.finds.storeForUser, {
    userId: existing.userId,
    items: [item],
  });
  const extra = await t.mutation(internal.finds.storeForUser, {
    userId: existing.userId,
    items: [{ url: "https://example.com/another-article", title: "Another" }],
  });
  expect(duplicate.added).toBe(0);
  expect(extra.added).toBe(1);
  expect(await user.query(api.finds.list, {})).toHaveLength(2);
});

test("an extracted find opens as an article and stays out of the saved queue", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const stored = await user.mutation(api.finds.storeExtracted, {
    url: "https://www.nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
    title: "The AI cost of JavaScript frameworks",
    imageUrl: "https://nolanlawson.com/image.jpg",
    bodyHtml: "<p>Hello</p>",
    wordCount: 1,
  });
  expect(stored.added).toBe(true);

  const again = await user.mutation(api.finds.storeExtracted, {
    url: "https://nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
    title: "The AI cost of JavaScript frameworks",
    imageUrl: "https://nolanlawson.com/image.jpg",
    bodyHtml: "<p>Hello</p>",
    wordCount: 1,
  });
  expect(again.added).toBe(false);
  expect(again.articleId).toBe(stored.articleId);

  const finds = await user.query(api.finds.list, {});
  expect(finds).toHaveLength(1);
  expect(finds[0]?.articleId).toBe(stored.articleId);
  expect(finds[0]?.imageUrl).toBe("https://nolanlawson.com/image.jpg");
  expect(await user.query(api.finds.pending, {})).toEqual([]);
  expect(await user.query(api.articles.list, {})).toEqual([]);
  expect((await user.query(api.articles.get, { id: stored.articleId }))?.title).toBe(
    "The AI cost of JavaScript frameworks",
  );

  await user.mutation(api.articles.save, {
    url: "https://nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
    title: "Saved copy",
    bodyHtml: "<p>Hello</p>",
    wordCount: 1,
  });
  const saved = await user.query(api.articles.list, {});
  expect(saved).toHaveLength(1);
  expect(saved[0]?._id).toBe(stored.articleId);
  expect(saved[0]?.title).toBe("Saved copy");
});

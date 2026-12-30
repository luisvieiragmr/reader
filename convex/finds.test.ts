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
  expect((await user.query(api.articles.get, { id: stored.articleId! }))?.title).toBe(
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

test("dismiss hides a find, enforces ownership, and prevents re-extraction from reviving it", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const other = asUser(t, "user_b");

  const stored = await user.mutation(api.finds.storeExtracted, {
    url: "https://simonwillison.net/2026/Nov/10/sqlite-vec/",
    title: "SQLite Vec",
    bodyHtml: "<p>Body</p>",
    wordCount: 100,
    score: 0.9,
  });
  const [find] = await user.query(api.finds.list, {});
  expect(find?.score).toBe(0.9);

  await expect(
    t.mutation(api.finds.dismiss, { id: find!._id }),
  ).rejects.toThrow("Not authenticated");
  await expect(
    other.mutation(api.finds.dismiss, { id: find!._id }),
  ).rejects.toThrow("Find not found.");

  await user.mutation(api.finds.dismiss, { id: find!._id });
  expect(await user.query(api.finds.list, {})).toEqual([]);

  const reExtracted = await user.mutation(api.finds.storeExtracted, {
    url: "https://simonwillison.net/2026/Nov/10/sqlite-vec/",
    title: "SQLite Vec Updated",
    bodyHtml: "<p>Body updated</p>",
    wordCount: 120,
    score: 0.99,
  });
  expect(reExtracted.added).toBe(false);
  expect(reExtracted.articleId).toBe(stored.articleId);
  expect(await user.query(api.finds.list, {})).toEqual([]);
  const row = await t.run(async (ctx) => ctx.db.get("finds", find!._id));
  expect(row?.status).toBe("dismissed");
  expect(row?.title).toBe("SQLite Vec");

  // Re-extracting a dismissed find must not mutate the existing article or insert one when absent.
  expect(
    (await user.query(api.articles.get, { id: stored.articleId! }))?.title,
  ).toBe("SQLite Vec");

  await user.mutation(api.finds.store, {
    items: [{ url: "https://example.com/dismissed-unextracted", title: "Nope" }],
  });
  const [unextractedDismissed] = await user.query(api.finds.list, {});
  await user.mutation(api.finds.dismiss, { id: unextractedDismissed!._id });
  const skipped = await user.mutation(api.finds.storeExtracted, {
    url: "https://example.com/dismissed-unextracted",
    title: "Should Not Create Article",
    bodyHtml: "<p>Nope</p>",
    wordCount: 5,
  });
  expect(skipped).toEqual({ added: false, articleId: null });
  expect(
    await user.query(api.articles.getByUrl, {
      url: "https://example.com/dismissed-unextracted",
    }),
  ).toBeNull();
});

test("save promotes an extracted find article with zero fetch and handles unextracted finds", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const other = asUser(t, "user_b");

  const extracted = await user.mutation(api.finds.storeExtracted, {
    url: "https://overreacted.io/a-chain-reaction/",
    title: "A Chain Reaction",
    bodyHtml: "<p>Content</p>",
    wordCount: 250,
    score: 0.85,
  });
  await user.mutation(api.finds.store, {
    items: [
      {
        url: "https://stripe.com/blog/payment-api-design",
        title: "Payment API Design",
      },
    ],
  });

  const listed = await user.query(api.finds.list, {});
  const extractedFind = listed.find((f) => f.articleId === extracted.articleId)!;
  const unextractedFind = listed.find((f) => f.articleId === undefined)!;

  await expect(
    t.mutation(api.finds.save, { id: extractedFind._id }),
  ).rejects.toThrow("Not authenticated");
  await expect(
    other.mutation(api.finds.save, { id: extractedFind._id }),
  ).rejects.toThrow("Find not found.");

  const promoted = await user.mutation(api.finds.save, {
    id: extractedFind._id,
  });
  expect(promoted).toEqual({
    articleId: extracted.articleId,
    needsFetch: false,
  });

  const savedArticles = await user.query(api.articles.list, {});
  expect(savedArticles.map((a) => a._id)).toEqual([extracted.articleId]);

  const signalRows = await t.run(async (ctx) => ctx.db.query("signals").take(10));
  expect(signalRows).toHaveLength(1);
  expect(signalRows[0]).toMatchObject({
    articleId: extracted.articleId,
    saved: true,
  });

  // Re-extraction must not pull a saved find back to "new" or overwrite the saved article.
  await user.mutation(api.finds.storeExtracted, {
    url: "https://overreacted.io/a-chain-reaction/",
    title: "A Chain Reaction v2",
    bodyHtml: "<p>Content v2</p>",
    wordCount: 260,
    score: 0.95,
  });
  const afterRerun = await t.run(async (ctx) =>
    ctx.db.get("finds", extractedFind._id),
  );
  expect(afterRerun?.status).toBe("saved");
  const savedAfterRerun = await user.query(api.articles.get, {
    id: extracted.articleId!,
  });
  expect(savedAfterRerun?.title).toBe("A Chain Reaction");
  expect(savedAfterRerun?.bodyHtml).toBe("<p>Content</p>");

  // Unextracted find stays "new" when needsFetch is true so a failed fallback fetch doesn't hide it.
  const fallback = await user.mutation(api.finds.save, {
    id: unextractedFind._id,
  });
  expect(fallback).toEqual({ articleId: null, needsFetch: true });
  const stillListed = await user.query(api.finds.list, {});
  expect(stillListed.map((f) => f._id)).toEqual([unextractedFind._id]);

  // Once the caller fetches and saves the article, a second finds.save marks it saved and links articleId.
  const fetchedId = await user.mutation(api.articles.save, {
    url: "https://stripe.com/blog/payment-api-design",
    title: "Payment API Design",
    bodyHtml: "<p>Fetched</p>",
    wordCount: 150,
  });
  const finalized = await user.mutation(api.finds.save, {
    id: unextractedFind._id,
  });
  expect(finalized).toEqual({ articleId: fetchedId, needsFetch: false });
  expect(await user.query(api.finds.list, {})).toEqual([]);

  // Passing optional articleId works even when canonical URL differed from find.url, and rejects other users' articles.
  await user.mutation(api.finds.store, {
    items: [{ url: "https://short.example.com/go/1", title: "Redirected Find" }],
  });
  const [redirectedFind] = await user.query(api.finds.list, {});
  const otherArticleId = await other.mutation(api.articles.save, {
    url: "https://other.example.com/private",
    title: "Other Private",
    bodyHtml: "<p>Secret</p>",
    wordCount: 10,
  });
  expect(
    await user.mutation(api.finds.save, {
      id: redirectedFind!._id,
      articleId: otherArticleId,
    }),
  ).toEqual({ articleId: null, needsFetch: true });

  const canonicalId = await user.mutation(api.articles.save, {
    url: "https://canonical.example.com/posts/full-story",
    title: "Full Story",
    bodyHtml: "<p>Full</p>",
    wordCount: 120,
  });
  expect(
    await user.mutation(api.finds.save, {
      id: redirectedFind!._id,
      articleId: canonicalId,
    }),
  ).toEqual({ articleId: canonicalId, needsFetch: false });
  expect(await user.query(api.finds.list, {})).toEqual([]);
});

test("knownUrls returns normalized URLs across all find statuses and saved articles only", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const other = asUser(t, "user_b");
  const userId = "https://clerk.example.com|user_a";

  await user.mutation(api.finds.store, {
    items: [
      { url: "https://www.example.com/new-post", title: "New" },
      { url: "https://example.com/dismissed-post", title: "Dismissed" },
    ],
  });
  await user.mutation(api.finds.storeExtracted, {
    url: "https://example.com/saved-find",
    title: "Saved Find",
    bodyHtml: "<p>Saved find</p>",
    wordCount: 10,
  });
  const finds = await user.query(api.finds.list, {});
  await user.mutation(api.finds.dismiss, {
    id: finds.find((f) => f.title === "Dismissed")!._id,
  });
  await user.mutation(api.finds.save, {
    id: finds.find((f) => f.title === "Saved Find")!._id,
  });
  await user.mutation(api.articles.save, {
    url: "https://www.saved.dev/post",
    title: "Saved Article",
    bodyHtml: "<p>Saved</p>",
    wordCount: 10,
  });
  // Bookmarks should be included in knownUrls; briefs and other users' URLs should not.
  await t.run(async (ctx) => {
    await ctx.db.insert("articles", {
      userId,
      url: "https://www.bookmarked.dev/post",
      title: "Bookmarked",
      bodyHtml: "<p>Bookmark</p>",
      wordCount: 5,
      origin: "bookmark",
    });
    await ctx.db.insert("articles", {
      userId,
      url: "urn:reader:brief:2026-11-14-123",
      title: "Brief",
      bodyHtml: "<p>Brief</p>",
      wordCount: 5,
      origin: "brief",
    });
  });
  await other.mutation(api.articles.save, {
    url: "https://other.dev/secret",
    title: "Other",
    bodyHtml: "<p>Other</p>",
    wordCount: 10,
  });

  const known = await user.query(api.finds.knownUrls, {});
  expect(known.sort()).toEqual([
    "https://bookmarked.dev/post",
    "https://example.com/dismissed-post",
    "https://example.com/new-post",
    "https://example.com/saved-find",
    "https://saved.dev/post",
  ]);
  const internalKnown = await t.query(internal.finds.knownUrlsForUser, {
    userId,
  });
  expect(internalKnown.sort()).toEqual(known.sort());
  await expect(t.query(api.finds.knownUrls, {})).rejects.toThrow(
    "Not authenticated",
  );
});

test("hostAffinity scores saved/dismissed finds and finished articles per user", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const other = asUser(t, "user_b");
  const userId = "https://clerk.example.com|user_a";

  await user.mutation(api.finds.storeExtracted, {
    url: "https://good.dev/1",
    title: "Good 1",
    bodyHtml: "<p>Good</p>",
    wordCount: 10,
  });
  await user.mutation(api.finds.store, {
    items: [
      { url: "https://bad.dev/1", title: "Bad 1" },
      { url: "https://neutral.dev/1", title: "Neutral 1" },
    ],
  });
  const finds = await user.query(api.finds.list, {});
  await user.mutation(api.finds.save, {
    id: finds.find((f) => f.host === "good.dev")!._id,
  });
  await user.mutation(api.finds.dismiss, {
    id: finds.find((f) => f.host === "bad.dev")!._id,
  });

  const finishedId = await user.mutation(api.articles.save, {
    url: "https://www.good.dev/deep-dive",
    title: "Deep Dive",
    bodyHtml: "<p>Long</p>",
    wordCount: 1000,
  });
  const partialId = await user.mutation(api.articles.save, {
    url: "https://partial.dev/half",
    title: "Half",
    bodyHtml: "<p>Half</p>",
    wordCount: 500,
  });
  await user.mutation(api.engagement.record, {
    articleId: finishedId,
    opened: true,
    dwellMs: 60_000,
    maxProgress: 85,
  });
  await user.mutation(api.engagement.record, {
    articleId: partialId,
    opened: true,
    dwellMs: 10_000,
    maxProgress: 50,
  });
  await other.mutation(api.finds.store, {
    items: [{ url: "https://other.dev/1", title: "Other" }],
  });

  const affinity = await user.query(api.finds.hostAffinity, {});
  expect(affinity).toEqual({
    "good.dev": 2.5,
    "bad.dev": -1,
  });
  expect(await t.query(internal.finds.hostAffinityForUser, { userId })).toEqual(
    affinity,
  );
  await expect(t.query(api.finds.hostAffinity, {})).rejects.toThrow(
    "Not authenticated",
  );
});

test("list sorts new finds by score desc, publishedAt desc, then creation time and caps at 20", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");

  // Insert 25 finds; highest scores inserted first to prove we don't just take newest 20.
  for (let i = 0; i < 25; i += 1) {
    await user.mutation(api.finds.storeExtracted, {
      url: `https://example.com/article-${i}`,
      title: `Article ${i}`,
      bodyHtml: "<p>Body</p>",
      wordCount: 100,
      publishedAt: 1_000 + i * 10,
      score: i === 0 ? 0.99 : i === 1 ? 0.5 : i === 2 ? 0.5 : 0.1 + i * 0.001,
    });
  }
  const listed = await user.query(api.finds.list, {});
  expect(listed).toHaveLength(20);
  // Highest score first, tie broken by publishedAt desc (article-2 > article-1).
  expect(listed[0]?.title).toBe("Article 0");
  expect(listed[0]?.score).toBe(0.99);
  expect(listed[1]?.title).toBe("Article 2");
  expect(listed[2]?.title).toBe("Article 1");
});

test("list applies read-time recency decay so fresh finds rise above stale higher-scored finds", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");
  const dayMs = 24 * 60 * 60 * 1000;
  const today = Date.parse("2026-12-22T10:00:00Z");

  await user.mutation(api.finds.storeExtracted, {
    url: "https://example.com/stale-high",
    title: "Stale High Score",
    bodyHtml: "<p>Old</p>",
    wordCount: 100,
    publishedAt: today - 4 * dayMs,
    score: 0.91,
  });
  await user.mutation(api.finds.storeExtracted, {
    url: "https://example.com/fresh-solid",
    title: "Fresh Solid Find",
    bodyHtml: "<p>New</p>",
    wordCount: 100,
    publishedAt: today,
    score: 0.65,
  });

  const listed = await user.query(api.finds.list, {});
  expect(listed.map((item) => item.title)).toEqual([
    "Fresh Solid Find",
    "Stale High Score",
  ]);
});

test("pending returns newer unextracted finds even when 20+ older finds are already materialized", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "user_a");

  for (let i = 0; i < 22; i += 1) {
    await user.mutation(api.finds.storeExtracted, {
      url: `https://example.com/materialized-${i}`,
      title: `Materialized ${i}`,
      bodyHtml: "<p>Body</p>",
      wordCount: 50,
    });
  }
  await user.mutation(api.finds.store, {
    items: [{ url: "https://example.com/fresh-pending", title: "Fresh Pending" }],
  });

  expect(await user.query(api.finds.pending, {})).toEqual([
    "https://example.com/fresh-pending",
  ]);
});

test("votes are private, reversible and independent of saving, dismissal and host affinity", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "reader");
  const other = asUser(t, "someone_else");
  const article = await user.mutation(api.finds.storeExtracted, {
    url: "https://example.com/film",
    title: "A film essay",
    bodyHtml: "<p>Example</p>",
    wordCount: 1,
  });
  const [find] = await user.query(api.finds.list, {});
  const id = find!._id;
  const vote = (vote: "up" | "down" | null) =>
    user.mutation(api.finds.setVote, { id, vote });
  const profile = () => user.query(api.finds.tasteProfile, { now: Date.now() });
  await expect(other.mutation(api.finds.setVote, { id, vote: "up" }))
    .rejects.toThrow("Find not found");
  await expect(t.mutation(api.finds.setVote, { id, vote: "down" }))
    .rejects.toThrow("Not authenticated");
  expect(await vote("up")).toBe(article.articleId);
  await vote("up");
  expect((await profile()).findVotes).toEqual([{ text: "A film essay", vote: "up" }]);
  expect((await other.query(api.finds.tasteProfile, { now: Date.now() })).findVotes).toEqual([]);
  expect(await user.query(api.articles.list, {})).toEqual([]);
  await vote("down");
  expect((await user.query(api.finds.list, {}))[0]).toMatchObject({ vote: "down", status: "new" });
  expect((await user.query(api.articles.get, { id: article.articleId! }))?.find)
    .toEqual({ id, vote: "down" });
  expect(await user.query(api.finds.hostAffinity, {})).toEqual({});
  expect((await profile()).findVotes).toEqual([{ text: "A film essay", vote: "down" }]);
  const later = Date.now() + 46 * 86_400_000;
  expect((await user.query(api.finds.tasteProfile, { now: later })).findVotes).toEqual([]);
  await vote(null);
  expect((await profile()).findVotes).toEqual([]);
  expect((await user.query(api.finds.list, {}))[0]?.vote).toBeUndefined();
});

test("votes survive save/unsave and stale article pruning, and articles.get matches redirected finds only", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "reader");
  const userId = "https://clerk.example.com|reader";

  // 1. Vote persists across save -> unsave and across stale found article pruning.
  const extracted = await user.mutation(api.finds.storeExtracted, {
    url: "https://example.com/slow-cinema",
    title: "Slow Cinema Essay",
    bodyHtml: "<p>Long essay</p>",
    wordCount: 500,
  });
  const [find] = await user.query(api.finds.list, {});
  await user.mutation(api.finds.setVote, { id: find!._id, vote: "up" });

  await user.mutation(api.articles.setSaved, { id: extracted.articleId!, saved: true });
  expect((await user.query(api.articles.get, { id: extracted.articleId! }))?.find).toEqual({
    id: find!._id,
    vote: "up",
  });
  await user.mutation(api.articles.setSaved, { id: extracted.articleId!, saved: false });
  expect((await user.query(api.finds.list, {}))[0]).toMatchObject({
    _id: find!._id,
    vote: "up",
    status: "new",
  });

  // Prune stale found article (>14d old) and verify the surviving Find keeps its vote.
  const futureNow = Date.now() + 20 * 86_400_000;
  const pruned = await t.mutation(internal.maintenance.pruneStaleFoundArticles, {
    now: futureNow,
  });
  expect(pruned.deleted).toBe(1);
  const surviving = await t.run(async (ctx) => ctx.db.get("finds", find!._id));
  expect(surviving?.articleId).toBeUndefined();
  expect(surviving?.vote).toBe("up");
  expect(
    (await user.query(api.finds.tasteProfile, { now: futureNow })).findVotes,
  ).toEqual([{ text: "Slow Cinema Essay", vote: "up" }]);

  // 2. Redirected find linked via articleId still exposes `find` in articles.get.
  await user.mutation(api.finds.store, {
    items: [{ url: "https://short.example.com/r/42", title: "Redirected Piece" }],
  });
  const redirectedFind = (await user.query(api.finds.list, {})).find(
    (row) => row.url === "https://short.example.com/r/42",
  )!;
  const canonicalArticleId = await user.mutation(api.articles.save, {
    url: "https://journal.example.com/posts/full-piece",
    title: "Redirected Piece",
    bodyHtml: "<p>Full text</p>",
    wordCount: 300,
  });
  await user.mutation(api.finds.save, {
    id: redirectedFind._id,
    articleId: canonicalArticleId,
  });
  await user.mutation(api.finds.setVote, { id: redirectedFind._id, vote: "down" });
  expect((await user.query(api.articles.get, { id: canonicalArticleId }))?.find).toEqual({
    id: redirectedFind._id,
    vote: "down",
  });

  // 3. Standalone saved articles and generated briefs have no Find vote control.
  const standaloneId = await user.mutation(api.articles.save, {
    url: "https://standalone.example.com/note",
    title: "Standalone Note",
    bodyHtml: "<p>Saved directly</p>",
    wordCount: 40,
  });
  const briefId = await t.run(async (ctx) =>
    ctx.db.insert("articles", {
      userId,
      url: "urn:reader:brief:2026-12-30-1",
      title: "Generated Brief",
      bodyHtml: "<p>Brief</p>",
      wordCount: 50,
      origin: "brief",
    }),
  );
  expect((await user.query(api.articles.get, { id: standaloneId }))?.find).toBeUndefined();
  expect((await user.query(api.articles.get, { id: briefId }))?.find).toBeUndefined();
});

test("dismissed voted finds do not starve the 20-vote taste profile window", async () => {
  const t = convexTest(schema, modules);
  const user = asUser(t, "reader");

  for (let i = 0; i < 20; i += 1) {
    await user.mutation(api.finds.store, {
      items: [{ url: `https://example.com/active-${i}`, title: `Active ${i}` }],
    });
  }
  const activeFinds = await user.query(api.finds.list, {});
  for (const row of activeFinds) {
    await user.mutation(api.finds.setVote, { id: row._id, vote: "up" });
  }

  // Add 5 newer voted finds and dismiss them; active votes must remain in the top 20.
  for (let i = 0; i < 5; i += 1) {
    await user.mutation(api.finds.store, {
      items: [{ url: `https://example.com/dismissed-${i}`, title: `Dismissed ${i}` }],
    });
  }
  const newest = await t.run(async (ctx) =>
    ctx.db
      .query("finds")
      .withIndex("by_user", (q) => q.eq("userId", "https://clerk.example.com|reader"))
      .order("desc")
      .take(5),
  );
  for (const row of newest) {
    await user.mutation(api.finds.setVote, { id: row._id, vote: "down" });
    await user.mutation(api.finds.dismiss, { id: row._id });
  }

  const profile = await user.query(api.finds.tasteProfile, { now: Date.now() });
  expect(profile.findVotes).toHaveLength(20);
  expect(profile.findVotes.every((entry) => entry.vote === "up")).toBe(true);
});

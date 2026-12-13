/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { promoteArticleToSaved } from "./articles";
const modules = import.meta.glob("./**/*.ts");
const article = { url: "https://example.com/article", title: "Article", bodyHtml: "<p>Hi</p>", wordCount: 1 };

describe("per-user article authorization", () => {
  test("OAuth and web identities share a queue; other users cannot read or overwrite it", async () => {
    const t = convexTest(schema, modules);
    const identity = { issuer: "https://clerk.example.com", subject: "user_a", tokenIdentifier: "https://clerk.example.com|user_a" };
    const web = t.withIdentity({ ...identity, aud: "convex" });
    const oauth = t.withIdentity({ ...identity, aud: "https://reader.example.com/api/mcp", scope: "profile" });
    const other = t.withIdentity({ issuer: identity.issuer, subject: "user_b", tokenIdentifier: `${identity.issuer}|user_b` });
    const id = await web.mutation(api.articles.save, article);
    expect((await oauth.query(api.articles.list, {}))[0]._id).toBe(id);
    expect(await other.query(api.articles.list, {})).toEqual([]);
    expect(await other.query(api.articles.get, { id })).toBeNull();
    expect(await other.query(api.articles.getByUrl, { url: article.url })).toBeNull();
    const otherId = await other.mutation(api.articles.save, { ...article, title: "Other" });
    expect(otherId).not.toBe(id);
    expect((await web.query(api.articles.get, { id }))?.title).toBe("Article");
    await oauth.mutation(api.articles.save, { ...article, title: "Updated" });
    expect((await web.query(api.articles.get, { id }))?.title).toBe("Updated");
  });
  test("anonymous access and user-ID impersonation are rejected", async () => {
    const t = convexTest(schema, modules);
    await expect(t.query(api.articles.list, {})).rejects.toThrow("Not authenticated");
    await expect(t.mutation(api.articles.save, article)).rejects.toThrow("Not authenticated");
    const user = t.withIdentity({ subject: "user_a" });
    // The public API must not accept a caller-selected owner.
    // @ts-expect-error Deliberately invalid caller-supplied ownership.
    await expect(user.mutation(api.articles.save, { ...article, userId: "user_b" })).rejects.toThrow();
  });
});

test("Convex rejects MCP tokens lacking the queue scope", async () => {
  vi.stubEnv("MCP_RESOURCE_URL", "https://reader.example.com/api/mcp");
  try {
    const t = convexTest(schema, modules).withIdentity({ subject: "user_a", aud: "https://reader.example.com/api/mcp", scope: "email" });
    await expect(t.query(api.articles.list, {})).rejects.toThrow("Missing MCP scope");
    await expect(t.mutation(api.articles.save, article)).rejects.toThrow("Missing MCP scope");
  } finally { vi.unstubAllEnvs(); }
});
test("Clerk scp tokens access only their own queue", async () => {
  const resource = "https://reader.example.com/api/mcp";
  vi.stubEnv("MCP_RESOURCE_URL", resource);
  try {
    const t = convexTest(schema, modules);
    const user = t.withIdentity({ subject: "clerk_scp_user", aud: resource, scp: ["profile"] });
    const other = t.withIdentity({ subject: "another_user", aud: resource, scp: ["profile"] });
    const id = await user.mutation(api.articles.save, article);
    expect((await user.query(api.articles.list, {}))[0]._id).toBe(id);
    expect(await other.query(api.articles.list, {})).toEqual([]);
    const unscoped = t.withIdentity({ subject: "clerk_scp_user", aud: resource, scp: ["email"] });
    await expect(unscoped.query(api.articles.list, {})).rejects.toThrow("Missing MCP scope");
  } finally { vi.unstubAllEnvs(); }
});

test("listBriefs returns the latest 20 briefs for the caller only", async () => {
  const t = convexTest(schema, modules);
  const issuer = "https://clerk.example.com";
  const userId = `${issuer}|user_a`;
  const user = t.withIdentity({ issuer, subject: "user_a", tokenIdentifier: userId });
  const other = t.withIdentity({ issuer, subject: "user_b", tokenIdentifier: `${issuer}|user_b` });

  await expect(t.query(api.articles.listBriefs, {})).rejects.toThrow("Not authenticated");

  await user.mutation(api.articles.save, article);
  await t.run(async (ctx) => {
    await ctx.db.insert("articles", {
      userId,
      url: "https://example.com/found",
      title: "Found",
      bodyHtml: "<p>Found</p>",
      wordCount: 1,
      origin: "found",
    });
    for (let i = 1; i <= 25; i += 1) {
      await ctx.db.insert("articles", {
        userId,
        url: `urn:reader:brief:2026-11-14-${i}`,
        title: `Brief ${i}`,
        source: "Brief",
        bodyHtml: `<p>Brief ${i}</p>`,
        wordCount: 10,
        origin: "brief",
      });
    }
    await ctx.db.insert("articles", {
      userId: `${issuer}|user_b`,
      url: "urn:reader:brief:2026-11-14-other",
      title: "Other Brief",
      source: "Brief",
      bodyHtml: "<p>Other</p>",
      wordCount: 10,
      origin: "brief",
    });
  });

  const briefs = await user.query(api.articles.listBriefs, {});
  expect(briefs).toHaveLength(20);
  expect(briefs[0]?.title).toBe("Brief 25");
  expect(briefs[19]?.title).toBe("Brief 6");
  expect((await other.query(api.articles.listBriefs, {})).map((b) => b.title)).toEqual([
    "Other Brief",
  ]);
});

test("promoteArticleToSaved promotes a found article and enforces ownership", async () => {
  const t = convexTest(schema, modules);
  const issuer = "https://clerk.example.com";
  const userId = `${issuer}|user_a`;
  const user = t.withIdentity({ issuer, subject: "user_a", tokenIdentifier: userId });

  const foundId = await t.run(async (ctx) =>
    ctx.db.insert("articles", {
      userId,
      url: "https://example.com/found-article",
      title: "Found Article",
      bodyHtml: "<p>Found</p>",
      wordCount: 50,
      origin: "found",
    }),
  );

  // Wrong user cannot promote.
  expect(
    await t.run(async (ctx) =>
      promoteArticleToSaved(ctx, `${issuer}|user_b`, foundId),
    ),
  ).toBeNull();
  expect(await user.query(api.articles.list, {})).toEqual([]);

  // Owner promotes it into saved queue and records a save signal.
  expect(
    await t.run(async (ctx) => promoteArticleToSaved(ctx, userId, foundId)),
  ).toBe(foundId);
  expect((await user.query(api.articles.list, {})).map((a) => a._id)).toEqual([
    foundId,
  ]);
  const signals = await t.run(async (ctx) => ctx.db.query("signals").take(5));
  expect(signals).toHaveLength(1);
  expect(signals[0]).toMatchObject({ articleId: foundId, saved: true });
});

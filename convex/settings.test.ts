/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const identity = {
  issuer: "https://clerk.example.com",
  subject: "user_a",
  tokenIdentifier: "https://clerk.example.com|user_a",
};

function asUser(t: ReturnType<typeof convexTest>, subject = "user_a") {
  return t.withIdentity({
    issuer: identity.issuer,
    subject,
    tokenIdentifier: `${identity.issuer}|${subject}`,
  });
}

describe("digest settings", () => {
  test("creates, updates, and deletes preferences for the signed-in user", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    expect(await user.query(api.settings.exists, {})).toBe(false);
    const created = await user.mutation(api.settings.create, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/"],
    });
    expect(created.topics).toEqual(["AI"]);
    expect(await user.query(api.settings.exists, {})).toBe(true);
    await expect(
      user.mutation(api.settings.create, {
        topics: ["AI"],
        enabled: true,
        urls: ["https://lobste.rs/"],
      }),
    ).rejects.toThrow("Preferences already exist.");
    const updated = await user.mutation(api.settings.update, {
      topics: ["Games"],
      enabled: false,
      urls: [],
    });
    expect(updated.topics).toEqual(["Games"]);
    expect(updated.enabled).toBe(false);
    expect(updated.sources).toEqual([]);
    await user.mutation(api.settings.remove, {});
    expect(await user.query(api.settings.exists, {})).toBe(false);
    expect(await user.query(api.settings.get, {})).toEqual({
      topics: [],
      enabled: false,
      nextRunAt: null,
      sources: [],
    });
    await expect(
      user.mutation(api.settings.update, {
        topics: ["AI"],
        enabled: false,
        urls: [],
      }),
    ).rejects.toThrow("Preferences not found.");
  });

  test("saves topics and links for the signed-in user only", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const other = asUser(t, "user_b");

    expect(await user.query(api.settings.get, {})).toEqual({
      topics: [],
      enabled: false,
      nextRunAt: null,
      sources: [],
    });

    const saved = await user.mutation(api.settings.save, {
      topics: [" AI ", "TypeScript, Node.js"],
      enabled: true,
      urls: ["lobste.rs", "https://www.rockpapershotgun.com/"],
    });

    expect(saved.topics).toEqual(["AI", "TypeScript", "Node.js"]);
    expect(saved.enabled).toBe(true);
    expect(typeof saved.nextRunAt).toBe("number");
    expect(saved.sources).toEqual([
      { url: "https://lobste.rs/", host: "lobste.rs" },
      {
        url: "https://rockpapershotgun.com/",
        host: "rockpapershotgun.com",
      },
    ]);

    expect(await other.query(api.settings.get, {})).toEqual({
      topics: [],
      enabled: false,
      nextRunAt: null,
      sources: [],
    });
  });

  test("keeps the due time when the schedule does not change, and drops removed links", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const first = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    const second = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      enabled: true,
      urls: ["news.ycombinator.com"],
    });
    expect(second.nextRunAt).toBe(first.nextRunAt);
    expect(second.sources).toEqual([
      { url: "https://news.ycombinator.com/", host: "news.ycombinator.com" },
    ]);

    const paused = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      enabled: false,
      urls: ["news.ycombinator.com"],
    });
    expect(paused.nextRunAt).toBeNull();
    expect(await user.query(api.settings.get, {})).toEqual(paused);
  });

  test("rejects anonymous access, impersonation, and invalid links", async () => {
    const t = convexTest(schema, modules);
    await expect(t.query(api.settings.get, {})).rejects.toThrow(
      "Not authenticated",
    );
    const user = asUser(t);
    await expect(
      user.mutation(api.settings.save, {
        topics: [],
        enabled: false,
        urls: [],
        // @ts-expect-error Deliberately invalid caller-supplied ownership.
        userId: "user_b",
      }),
    ).rejects.toThrow();
    await expect(
      user.mutation(api.settings.save, {
        topics: ["AI"],
        enabled: false,
        urls: ["javascript:alert(1)"],
      }),
    ).rejects.toThrow("Enter a valid http(s) link.");
    await expect(
      user.mutation(api.settings.save, {
        topics: Array.from({ length: 31 }, (_, index) => `topic ${index}`),
        enabled: false,
        urls: [],
      }),
    ).rejects.toThrow("Add at most 30 topics.");
  });

  test("claims a due homepage visit once within the 4 hour window", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/"],
    });
    const before = Date.now();
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: true,
    });
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });
    const settings = await user.query(api.settings.get, {});
    expect(settings.nextRunAt).toBeGreaterThanOrEqual(before + 4 * 60 * 60 * 1000);
  });

  test("skips a visit that is not due, unsigned, disabled, or missing links", async () => {
    const t = convexTest(schema, modules);
    await expect(t.mutation(api.settings.claimCollect, {})).rejects.toThrow(
      "Not authenticated",
    );

    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;
    const nextRunAt = Date.now() + 60_000;
    await t.run(async (ctx) => {
      await ctx.db.insert("preferences", {
        userId,
        topics: ["AI"],
        enabled: true,
        nextRunAt,
      });
      await ctx.db.insert("sources", {
        userId,
        url: "https://lobste.rs/",
        host: "lobste.rs",
        position: 0,
      });
    });
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });
    expect((await user.query(api.settings.get, {})).nextRunAt).toBe(nextRunAt);

    const dueAt = Date.now() - 1;
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .unique();
      if (!row) {
        throw new Error("missing preferences");
      }
      await ctx.db.patch(row._id, { nextRunAt: dueAt });
    });
    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: [],
    });
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });
    expect((await user.query(api.settings.get, {})).nextRunAt).toBe(dueAt);

    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: false,
      urls: ["https://lobste.rs/"],
    });
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });
  });

  test("creates, updates, and deletes preferences for the signed-in user", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    expect(await user.query(api.settings.exists, {})).toBe(false);
    const created = await user.mutation(api.settings.create, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/"],
    });
    expect(created.topics).toEqual(["AI"]);
    expect(await user.query(api.settings.exists, {})).toBe(true);
    await expect(
      user.mutation(api.settings.create, {
        topics: ["AI"],
        enabled: true,
        urls: ["https://lobste.rs/"],
      }),
    ).rejects.toThrow("Preferences already exist.");
    const updated = await user.mutation(api.settings.update, {
      topics: ["Games"],
      enabled: false,
      urls: [],
    });
    expect(updated.topics).toEqual(["Games"]);
    expect(updated.sources).toEqual([]);
    await user.mutation(api.settings.remove, {});
    expect(await user.query(api.settings.exists, {})).toBe(false);
    expect(await user.query(api.settings.get, {})).toEqual({
      topics: [],
      enabled: false,
      nextRunAt: null,
      sources: [],
    });
    await expect(
      user.mutation(api.settings.update, {
        topics: ["AI"],
        enabled: false,
        urls: [],
      }),
    ).rejects.toThrow("Preferences not found.");
  });
});

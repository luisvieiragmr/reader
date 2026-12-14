/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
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

afterEach(() => {
  vi.useRealTimers();
});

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
    expect(created.briefsEnabled).toBe(true);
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
    expect(updated.briefsEnabled).toBe(false);
    expect(updated.sources).toEqual([]);
    await user.mutation(api.settings.remove, {});
    expect(await user.query(api.settings.exists, {})).toBe(false);
    expect(await user.query(api.settings.get, {})).toEqual({
      topics: [],
      enabled: false,
      briefsEnabled: false,
      autoLearnEnabled: true,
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
      briefsEnabled: false,
      autoLearnEnabled: true,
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
    expect(saved.briefsEnabled).toBe(true);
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
      briefsEnabled: false,
      autoLearnEnabled: true,
      nextRunAt: null,
      sources: [],
    });
  });

  test("preserves due time when unchanged, invalidates 4h cooldown when topics or sources change, and drops removed links", async () => {
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);

    const t = convexTest(schema, modules);
    const user = asUser(t);
    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    // Claim collect so user enters 4h cooldown.
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: true,
    });
    const cooldownNextRun = (await user.query(api.settings.get, {})).nextRunAt!;
    expect(cooldownNextRun).toBeGreaterThanOrEqual(t0 + 4 * 60 * 60 * 1000);

    // Saving identical topics and sources preserves cooldown.
    vi.setSystemTime(t0 + 60_000);
    const unchanged = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    expect(unchanged.nextRunAt).toBe(cooldownNextRun);

    // Changing topics invalidates cooldown immediately.
    const tEditTopics = t0 + 120_000;
    vi.setSystemTime(tEditTopics);
    const editedTopics = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    expect(editedTopics.nextRunAt).toBeCloseTo(tEditTopics, -2);

    // Re-enter cooldown, then change sources -> invalidates cooldown immediately.
    await user.mutation(api.settings.claimCollect, {});
    const tEditSources = t0 + 180_000;
    vi.setSystemTime(tEditSources);
    const editedSources = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      enabled: true,
      urls: ["news.ycombinator.com"],
    });
    expect(editedSources.nextRunAt).toBeCloseTo(tEditSources, -2);
    expect(editedSources.sources).toEqual([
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

  test("briefsEnabled defaults to enabled and can be toggled independently", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;

    // Legacy row without briefsEnabled falls back to enabled.
    await t.run(async (ctx) => {
      await ctx.db.insert("preferences", {
        userId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: null,
      });
    });
    expect((await user.query(api.settings.get, {})).briefsEnabled).toBe(true);

    // Explicit briefsEnabled: false while enabled stays true.
    const disabledBriefs = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      briefsEnabled: false,
      urls: [],
    });
    expect(disabledBriefs.briefsEnabled).toBe(false);

    // Preserved when subsequent save omits briefsEnabled.
    const afterTopicEdit = await user.mutation(api.settings.save, {
      topics: ["AI", "Rust"],
      enabled: true,
      urls: [],
    });
    expect(afterTopicEdit.briefsEnabled).toBe(false);

    // Can enable briefs even while finds enabled is false via saveForUser.
    const enabledBriefs = await t.mutation(internal.settings.saveForUser, {
      userId,
      topics: ["AI", "Rust"],
      enabled: false,
      briefsEnabled: true,
      urls: [],
    });
    expect(enabledBriefs.enabled).toBe(false);
    expect(enabledBriefs.briefsEnabled).toBe(true);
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

  test("claims a due homepage visit once within the 4 hour window and schedules collect", async () => {
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);

    const t = convexTest(schema, modules);
    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;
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
    expect(settings.nextRunAt).toBeGreaterThanOrEqual(
      before + 4 * 60 * 60 * 1000,
    );

    const scheduled = await t.run(async (ctx) =>
      ctx.db.system.query("_scheduled_functions").take(10),
    );
    const collectJobs = scheduled.filter((job) =>
      job.name.includes("collect"),
    );
    expect(collectJobs).toHaveLength(1);
    expect(collectJobs[0]?.args[0]).toEqual({
      userId,
      expectedNextRunAt: settings.nextRunAt,
    });
  });

  test("skips a visit that is not due, unsigned, disabled, or missing links", async () => {
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);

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

    const savedEmpty = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: [],
    });
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });
    expect((await user.query(api.settings.get, {})).nextRunAt).toBe(
      savedEmpty.nextRunAt,
    );

    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: false,
      urls: ["https://lobste.rs/"],
    });
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });
  });

  test("records source health metadata, clears lastError, and exposes metadata in get and forCollect", async () => {
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);

    const t = convexTest(schema, modules);
    const user = asUser(t);
    const other = asUser(t, "user_b");
    const userId = `${identity.issuer}|user_a`;

    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://simonwillison.net/", "https://lobste.rs/"],
    });

    await expect(
      t.mutation(api.settings.recordSourceStatus, {
        updates: [{ url: "https://simonwillison.net/", lastFetchedAt: t0 }],
      }),
    ).rejects.toThrow("Not authenticated");

    // Other user cannot update user_a's sources.
    expect(
      await other.mutation(api.settings.recordSourceStatus, {
        updates: [
          {
            url: "https://simonwillison.net/",
            kind: "publication",
            lastFetchedAt: t0,
            lastError: "spoofed",
          },
        ],
      }),
    ).toEqual({ updated: 0 });

    expect(
      await user.mutation(api.settings.recordSourceStatus, {
        updates: [
          {
            url: "https://www.simonwillison.net/",
            kind: "feed",
            feedUrl: "https://simonwillison.net/atom/everything/",
            lastFetchedAt: t0,
            lastError: "HTTP 503",
            itemCount: 0,
          },
          {
            url: "https://lobste.rs/",
            kind: "aggregator",
            lastFetchedAt: t0,
            itemCount: 15,
          },
        ],
      }),
    ).toEqual({ updated: 2 });

    const withError = await user.query(api.settings.get, {});
    expect(withError.sources).toEqual([
      {
        url: "https://simonwillison.net/",
        host: "simonwillison.net",
        kind: "feed",
        feedUrl: "https://simonwillison.net/atom/everything/",
        lastFetchedAt: t0,
        lastError: "HTTP 503",
        itemCount: 0,
      },
      {
        url: "https://lobste.rs/",
        host: "lobste.rs",
        kind: "aggregator",
        lastFetchedAt: t0,
        itemCount: 15,
      },
    ]);

    // Clearing lastError via undefined / null works via internal mutation too.
    await t.mutation(internal.settings.recordSourceStatusForUser, {
      userId,
      updates: [
        {
          url: "https://simonwillison.net/",
          lastFetchedAt: t0 + 1000,
          lastError: null,
          itemCount: 8,
        },
      ],
    });
    const recovered = await user.query(api.settings.get, {});
    expect(recovered.sources[0]).toEqual({
      url: "https://simonwillison.net/",
      host: "simonwillison.net",
      kind: "feed",
      feedUrl: "https://simonwillison.net/atom/everything/",
      lastFetchedAt: t0 + 1000,
      itemCount: 8,
    });
    expect("lastError" in recovered.sources[0]!).toBe(false);

    // forCollect returns source metadata too.
    const target = await t.query(internal.settings.forCollect, {
      userId,
      expectedNextRunAt: recovered.nextRunAt!,
    });
    expect(target?.sources[0]).toMatchObject({
      url: "https://simonwillison.net/",
      kind: "feed",
      feedUrl: "https://simonwillison.net/atom/everything/",
    });
  });

  test("validates, normalizes, and clears feedUrl in recordSourceStatus and recordSourceStatusForUser", async () => {
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;

    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://simonwillison.net/"],
    });

    await expect(
      user.mutation(api.settings.recordSourceStatus, {
        updates: [
          {
            url: "https://simonwillison.net/",
            feedUrl: "javascript:alert(1)",
            lastFetchedAt: t0,
          },
        ],
      }),
    ).rejects.toThrow("Enter a valid http(s) link.");

    await expect(
      t.mutation(internal.settings.recordSourceStatusForUser, {
        userId,
        updates: [
          {
            url: "https://simonwillison.net/",
            feedUrl: "file:///etc/passwd",
            lastFetchedAt: t0,
          },
        ],
      }),
    ).rejects.toThrow("Enter a valid http(s) link.");

    await user.mutation(api.settings.recordSourceStatus, {
      updates: [
        {
          url: "https://simonwillison.net/",
          feedUrl: "https://www.simonwillison.net/atom/everything/#top",
          lastFetchedAt: t0,
        },
      ],
    });
    expect((await user.query(api.settings.get, {})).sources[0]?.feedUrl).toBe(
      "https://simonwillison.net/atom/everything/",
    );

    // Passing feedUrl: null explicitly clears the cached feedUrl.
    await user.mutation(api.settings.recordSourceStatus, {
      updates: [
        {
          url: "https://simonwillison.net/",
          feedUrl: null,
          lastFetchedAt: t0 + 1000,
        },
      ],
    });
    expect(
      "feedUrl" in (await user.query(api.settings.get, {})).sources[0]!,
    ).toBe(false);
  });

  test("autoLearnEnabled persists independently and discoveryConfig merges active learned interests while respecting mutes", async () => {
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;
    const now = Date.parse("2026-11-15T10:00:00Z");

    await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/"],
    });

    await t.run(async (ctx) => {
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "topic",
        key: "compilers",
        label: "Compilers",
        status: "active",
        score: 4.5,
        evidenceCount: 4,
        distinctDays: 3,
        lastDayKey: "2026-11-15",
        lastSeenAt: now,
        lastUpdatedAt: now,
        sampleArticleIds: [],
      });
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "topic",
        key: "toilet seats",
        label: "Toilet seats",
        status: "muted",
        score: 1,
        evidenceCount: 1,
        distinctDays: 1,
        lastDayKey: "2026-11-15",
        lastSeenAt: now,
        lastUpdatedAt: now,
        sampleArticleIds: [],
      });
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "source",
        key: "simonwillison.net",
        label: "simonwillison.net",
        sourceUrl: "https://simonwillison.net/",
        status: "active",
        score: 4,
        evidenceCount: 3,
        distinctDays: 2,
        lastDayKey: "2026-11-15",
        lastSeenAt: now,
        lastUpdatedAt: now,
        sampleArticleIds: [],
      });
    });

    const configOn = await user.query(api.settings.discoveryConfig, {});
    expect(configOn.topics).toEqual(["AI", "Compilers"]);
    expect(configOn.mutedTopics).toEqual(["Toilet seats"]);
    expect(configOn.sources.map((s) => s.host)).toEqual([
      "lobste.rs",
      "simonwillison.net",
    ]);

    const disabled = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      autoLearnEnabled: false,
      urls: ["https://lobste.rs/"],
    });
    expect(disabled.autoLearnEnabled).toBe(false);

    const configOff = await user.query(api.settings.discoveryConfig, {});
    expect(configOff.topics).toEqual(["AI"]);
    expect(configOff.mutedTopics).toEqual(["Toilet seats"]);
    expect(configOff.sources.map((s) => s.host)).toEqual(["lobste.rs"]);
  });
});

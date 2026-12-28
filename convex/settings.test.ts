/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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
    vi.useFakeTimers();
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
    vi.useFakeTimers();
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

  test("preserves due time when unchanged, immediately schedules collect when topics or sources change, and drops removed links", async () => {
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);

    const t = convexTest(schema, modules);
    const user = asUser(t);
    const initial = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    // Initial save with topics and sources schedules immediately and enters 4h cooldown.
    const cooldownNextRun = initial.nextRunAt!;
    expect(cooldownNextRun).toBe(t0 + 4 * 60 * 60 * 1000);
    expect(await user.mutation(api.settings.claimCollect, {})).toEqual({
      scheduled: false,
    });

    // Saving identical topics and sources preserves cooldown without scheduling another run.
    vi.setSystemTime(t0 + 60_000);
    const unchanged = await user.mutation(api.settings.save, {
      topics: ["AI"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    expect(unchanged.nextRunAt).toBe(cooldownNextRun);

    // Changing topics immediately schedules a fresh collect and advances the cooldown.
    const tEditTopics = t0 + 120_000;
    vi.setSystemTime(tEditTopics);
    const editedTopics = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      enabled: true,
      urls: ["https://lobste.rs/", "https://news.ycombinator.com/"],
    });
    expect(editedTopics.nextRunAt).toBe(tEditTopics + 4 * 60 * 60 * 1000);

    // Changing sources also immediately schedules a fresh collect and drops removed links.
    const tEditSources = t0 + 180_000;
    vi.setSystemTime(tEditSources);
    const editedSources = await user.mutation(api.settings.save, {
      topics: ["AI", "React"],
      enabled: true,
      urls: ["news.ycombinator.com"],
    });
    expect(editedSources.nextRunAt).toBe(tEditSources + 4 * 60 * 60 * 1000);
    expect(editedSources.sources).toEqual([
      { url: "https://news.ycombinator.com/", host: "news.ycombinator.com" },
    ]);

    const scheduled = await t.run(async (ctx) =>
      ctx.db.system.query("_scheduled_functions").take(10),
    );
    expect(scheduled.filter((job) => job.name.includes("collect"))).toHaveLength(
      3,
    );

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

  test("claims a due collect once within the 4 hour window and schedules collect", async () => {
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);

    const t = convexTest(schema, modules);
    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;
    await t.run(async (ctx) => {
      await ctx.db.insert("preferences", {
        userId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: t0,
        lastActiveAt: t0,
      });
      await ctx.db.insert("sources", {
        userId,
        url: "https://lobste.rs/",
        host: "lobste.rs",
        position: 0,
      });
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

  test("claimDue runs every 4h for active users, drops to 24h when inactive, and resumes 4h on new activity", async () => {
    vi.useFakeTimers();
    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    const t0 = Date.parse("2026-11-20T10:00:00Z");
    vi.setSystemTime(t0);

    const t = convexTest(schema, modules);
    const activeId = `${identity.issuer}|active_user`;
    const inactiveId = `${identity.issuer}|inactive_user`;
    const emptyId = `${identity.issuer}|empty_user`;
    const pausedId = `${identity.issuer}|paused_user`;
    const futureId = `${identity.issuer}|future_user`;
    const inactiveClient = asUser(t, "inactive_user");

    let inactiveArticleId!: Id<"articles">;
    await t.run(async (ctx) => {
      // Active user (active 2 hours ago) -> due now -> should advance +4h
      await ctx.db.insert("preferences", {
        userId: activeId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: t0 - 1000,
        lastActiveAt: t0 - 2 * HOUR_MS,
      });
      await ctx.db.insert("sources", {
        userId: activeId,
        url: "https://lobste.rs/",
        host: "lobste.rs",
        position: 0,
      });

      // Inactive user (last active 3 days ago, past 2-day threshold) -> due now -> should advance +24h
      await ctx.db.insert("preferences", {
        userId: inactiveId,
        topics: ["Rust"],
        enabled: true,
        nextRunAt: t0 - 1000,
        lastActiveAt: t0 - 3 * DAY_MS,
      });
      await ctx.db.insert("sources", {
        userId: inactiveId,
        url: "https://simonwillison.net/",
        host: "simonwillison.net",
        position: 0,
      });
      inactiveArticleId = await ctx.db.insert("articles", {
        userId: inactiveId,
        url: "https://simonwillison.net/post",
        title: "Post",
        bodyHtml: "<p>Body</p>",
        wordCount: 100,
        origin: "found",
      });

      // Enabled user with no sources -> skipped without stalling queue (pushed +24h)
      await ctx.db.insert("preferences", {
        userId: emptyId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: t0 - 1000,
        lastActiveAt: t0,
      });

      // Disabled user -> ignored
      await ctx.db.insert("preferences", {
        userId: pausedId,
        topics: ["AI"],
        enabled: false,
        nextRunAt: null,
        lastActiveAt: t0,
      });

      // Future user -> ignored
      await ctx.db.insert("preferences", {
        userId: futureId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: t0 + 2 * HOUR_MS,
        lastActiveAt: t0,
      });
      await ctx.db.insert("sources", {
        userId: futureId,
        url: "https://lobste.rs/",
        host: "lobste.rs",
        position: 0,
      });
    });

    const scheduledCount = await t.mutation(internal.settings.claimDue, {});
    expect(scheduledCount).toBe(2);

    const rows = await t.run(async (ctx) => {
      const read = (userId: string) =>
        ctx.db
          .query("preferences")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .unique();
      return {
        active: await read(activeId),
        inactive: await read(inactiveId),
        empty: await read(emptyId),
        paused: await read(pausedId),
        future: await read(futureId),
      };
    });

    expect(rows.active?.nextRunAt).toBe(t0 + 4 * HOUR_MS);
    expect(rows.inactive?.nextRunAt).toBe(t0 + 24 * HOUR_MS);
    expect(rows.empty?.nextRunAt).toBe(t0 + 24 * HOUR_MS);
    expect(rows.paused?.nextRunAt).toBeNull();
    expect(rows.future?.nextRunAt).toBe(t0 + 2 * HOUR_MS);

    // Calling claimDue immediately again schedules nothing.
    expect(await t.mutation(internal.settings.claimDue, {})).toBe(0);

    // When the inactive user returns 6 hours later and reads an article,
    // lastActiveAt refreshes and nextRunAt pulls back from +24h to now so
    // the next cron tick collects immediately on the 4h cadence.
    const tReturn = t0 + 6 * HOUR_MS;
    vi.setSystemTime(tReturn);
    await inactiveClient.mutation(api.engagement.record, {
      articleId: inactiveArticleId,
      opened: true,
      dwellMs: 10_000,
      maxProgress: 50,
    });

    const resumedPref = await t.run(async (ctx) =>
      ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", inactiveId))
        .unique(),
    );
    expect(resumedPref?.lastActiveAt).toBe(tReturn);
    expect(resumedPref?.nextRunAt).toBe(tReturn);

    // Next cron run claims active, future (due at +2h), and the newly resumed user (all on 4h cadence).
    expect(await t.mutation(internal.settings.claimDue, {})).toBe(3);
    const afterResume = await t.run(async (ctx) =>
      ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", inactiveId))
        .unique(),
    );
    expect(afterResume?.nextRunAt).toBeGreaterThanOrEqual(
      tReturn + 4 * HOUR_MS,
    );
    expect(afterResume?.nextRunAt).toBeLessThan(
      tReturn + 4 * HOUR_MS + 1000,
    );
  });

  test("claimDue backfills lastActiveAt from legacy user activity when unset", async () => {
    vi.useFakeTimers();
    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    const tCreated = Date.parse("2026-11-01T10:00:00Z");
    vi.setSystemTime(tCreated);

    const t = convexTest(schema, modules);
    const legacyActiveId = `${identity.issuer}|legacy_active`;
    const legacyDormantId = `${identity.issuer}|legacy_dormant`;

    await t.run(async (ctx) => {
      await ctx.db.insert("preferences", {
        userId: legacyActiveId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: tCreated,
      });
      await ctx.db.insert("sources", {
        userId: legacyActiveId,
        url: "https://lobste.rs/",
        host: "lobste.rs",
        position: 0,
      });
      await ctx.db.insert("preferences", {
        userId: legacyDormantId,
        topics: ["AI"],
        enabled: true,
        nextRunAt: tCreated,
      });
      await ctx.db.insert("sources", {
        userId: legacyDormantId,
        url: "https://lobste.rs/",
        host: "lobste.rs",
        position: 0,
      });
    });

    // Advance 10 days; only legacyActive saves a manual article recently.
    const tRecentSave = tCreated + 9 * DAY_MS;
    vi.setSystemTime(tRecentSave);
    await t.run(async (ctx) => {
      await ctx.db.insert("articles", {
        userId: legacyActiveId,
        url: "https://example.com/recent",
        title: "Recent save",
        bodyHtml: "<p>Body</p>",
        wordCount: 200,
        origin: "saved",
      });
    });

    const tCron = tCreated + 10 * DAY_MS;
    vi.setSystemTime(tCron);
    expect(await t.mutation(internal.settings.claimDue, {})).toBe(2);

    const [activeRow, dormantRow] = await t.run(async (ctx) => [
      await ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", legacyActiveId))
        .unique(),
      await ctx.db
        .query("preferences")
        .withIndex("by_user", (q) => q.eq("userId", legacyDormantId))
        .unique(),
    ]);
    expect(activeRow?.nextRunAt).toBe(tCron + 4 * HOUR_MS);
    expect(activeRow?.lastActiveAt).toBeGreaterThanOrEqual(tRecentSave);
    expect(dormantRow?.nextRunAt).toBe(tCron + 24 * HOUR_MS);
    expect(dormantRow?.lastActiveAt).toBeLessThanOrEqual(tCreated + 1000);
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
    vi.useFakeTimers();
    const t0 = Date.parse("2026-11-13T10:00:00Z");
    vi.setSystemTime(t0);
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
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const userId = `${identity.issuer}|user_a`;
    const now = Date.parse("2026-11-15T10:00:00Z");
    vi.setSystemTime(now);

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

  test("patch applies delta and replacement edits, deduplicates learned interests, and isolates users", async () => {
    vi.useFakeTimers();
    const now = Date.parse("2026-11-16T10:00:00Z");
    vi.setSystemTime(now);
    const t = convexTest(schema, modules);
    const user = asUser(t);
    const other = asUser(t, "user_b");
    const userId = `${identity.issuer}|user_a`;

    // Seed initial preferences from empty state via patch.
    const seeded = await user.mutation(api.settings.patch, {
      addTopics: ["AI & Agents", "Databases"],
      addUrls: ["https://simonwillison.net/atom/", "https://lobste.rs/"],
      enabled: true,
      briefsEnabled: true,
    });
    expect(seeded.topics).toEqual(["AI & Agents", "Databases"]);
    expect(seeded.sources.map((s) => s.url)).toEqual([
      "https://simonwillison.net/atom/",
      "https://lobste.rs/",
    ]);
    expect(seeded.enabled).toBe(true);
    expect(seeded.briefsEnabled).toBe(true);
    expect(seeded.autoLearnEnabled).toBe(true);

    // Seed learned/adjacent/muted rows to verify deduplication when added manually.
    await t.run(async (ctx) => {
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "topic",
        key: "compilers",
        label: "Compilers",
        status: "suggested",
        origin: "adjacent",
        score: 1,
        evidenceCount: 0,
        distinctDays: 0,
        lastDayKey: "2026-11-16",
        lastSeenAt: now,
        lastUpdatedAt: now,
        sampleArticleIds: [],
      });
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "topic",
        key: "rust",
        label: "Rust",
        status: "muted",
        score: 0,
        evidenceCount: 0,
        distinctDays: 0,
        lastDayKey: "2026-11-16",
        lastSeenAt: now,
        lastUpdatedAt: now,
        sampleArticleIds: [],
      });
      await ctx.db.insert("learnedInterests", {
        userId,
        kind: "source",
        key: "jvns.ca",
        label: "jvns.ca",
        sourceUrl: "https://jvns.ca/",
        status: "active",
        score: 4,
        evidenceCount: 3,
        distinctDays: 2,
        lastDayKey: "2026-11-16",
        lastSeenAt: now,
        lastUpdatedAt: now,
        sampleArticleIds: [],
      });
    });

    // Delta remove (case/punctuation-insensitive topic + domain-level source removal) and add.
    const patched = await user.mutation(api.settings.patch, {
      removeTopics: ["ai and agents"],
      addTopics: ["Compilers", "Rust"],
      removeUrls: ["simonwillison.net"],
      addUrls: ["jvns.ca"],
      autoLearnEnabled: false,
    });
    expect(patched.topics).toEqual(["Databases", "Compilers", "Rust"]);
    expect(patched.sources.map((s) => s.url)).toEqual([
      "https://lobste.rs/",
      "https://jvns.ca/",
    ]);
    expect(patched.autoLearnEnabled).toBe(false);
    expect(patched.enabled).toBe(true);

    // Matching learned, adjacent, and explicitly re-added muted rows were cleaned up.
    const learnedAfter = await user.query(api.learning.list, {});
    expect(learnedAfter.suggestedTopics).toEqual([]);
    expect(learnedAfter.sources).toEqual([]);
    expect(learnedAfter.muted).toEqual([]);

    // Conflicting replacement + delta arguments are rejected.
    await expect(
      user.mutation(api.settings.patch, {
        topics: ["SQLite"],
        addTopics: ["Postgres"],
      }),
    ).rejects.toThrow("Pass either topics");
    await expect(
      user.mutation(api.settings.patch, {
        urls: ["https://lobste.rs/"],
        removeUrls: ["lobste.rs"],
      }),
    ).rejects.toThrow("Pass either urls");

    // Other user remains isolated.
    expect(await other.query(api.settings.get, {})).toEqual({
      topics: [],
      enabled: false,
      briefsEnabled: false,
      autoLearnEnabled: true,
      nextRunAt: null,
      sources: [],
    });
  });
});

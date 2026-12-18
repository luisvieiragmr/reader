/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("X bookmarks Convex backend", () => {
  test("enforces auth, isolates users, and never exposes encrypted tokens", async () => {
    const t = convexTest(schema, modules);
    const alice = t.withIdentity({ subject: "alice" });
    const bob = t.withIdentity({ subject: "bob" });

    await expect(t.query(api.xBookmarks.status, {})).rejects.toThrow(
      "Not authenticated",
    );
    expect(await alice.query(api.xBookmarks.status, {})).toBeNull();

    const aliceUserId = await alice.run(async (ctx) => {
      const id = await ctx.auth.getUserIdentity();
      return id!.tokenIdentifier;
    });

    await t.mutation(internal.xBookmarks.saveConnection, {
      userId: aliceUserId,
      xUserId: "9001",
      xUsername: "alice_reads",
      xName: "Alice",
      encryptedAccessToken: "v1.secret.access.cipher",
      encryptedRefreshToken: "v1.secret.refresh.cipher",
      tokenExpiresAt: Date.now() + 3600_000,
      scope: "bookmark.read tweet.read users.read offline.access",
      scheduleInitialSync: false,
    });

    const aliceStatus = await alice.query(api.xBookmarks.status, {});
    expect(aliceStatus).toMatchObject({
      connected: true,
      xUserId: "9001",
      xUsername: "alice_reads",
      xName: "Alice",
      syncEnabled: true,
    });
    expect(aliceStatus).not.toHaveProperty("encryptedAccessToken");
    expect(aliceStatus).not.toHaveProperty("encryptedRefreshToken");

    // Bob cannot view or mutate Alice's connection.
    expect(await bob.query(api.xBookmarks.status, {})).toBeNull();
    await expect(
      bob.mutation(api.xBookmarks.setSyncEnabled, { enabled: false }),
    ).rejects.toThrow("X account is not connected.");

    // Alice can disable and re-enable hourly sync.
    await alice.mutation(api.xBookmarks.setSyncEnabled, { enabled: false });
    expect((await alice.query(api.xBookmarks.status, {}))?.syncEnabled).toBe(
      false,
    );
    await alice.mutation(api.xBookmarks.setSyncEnabled, { enabled: true });
    expect((await alice.query(api.xBookmarks.status, {}))?.syncEnabled).toBe(
      true,
    );
  });

  test("deduplicates imported bookmarks and prevents overlapping manual syncs", async () => {
    const t = convexTest(schema, modules);
    const alice = t.withIdentity({ subject: "alice" });
    const aliceUserId = await alice.run(async (ctx) => {
      const id = await ctx.auth.getUserIdentity();
      return id!.tokenIdentifier;
    });

    await t.mutation(internal.xBookmarks.saveConnection, {
      userId: aliceUserId,
      xUserId: "9002",
      xUsername: "alice_reads",
      encryptedAccessToken: "v1.enc.access.token",
      tokenExpiresAt: Date.now() + 3600_000,
      scope: "bookmark.read tweet.read users.read",
      scheduleInitialSync: false,
    });

    const firstStart = await t.mutation(internal.xBookmarks.beginManualSync, {
      userId: aliceUserId,
    });
    expect(firstStart.status).toBe("started");
    if (firstStart.status !== "started") throw new Error("expected started");

    // Second concurrent start is rejected while lock is active.
    const secondStart = await t.mutation(internal.xBookmarks.beginManualSync, {
      userId: aliceUserId,
    });
    expect(secondStart).toEqual({ status: "already_syncing" });

    const saved = await t.mutation(internal.xBookmarks.saveImportedBookmark, {
      userId: aliceUserId,
      tweetId: "tweet-1",
      syncedAt: Date.now(),
      articles: [
        {
          url: "https://example.com/essay-1",
          title: "Essay One",
          bodyHtml: "Body of essay one",
          wordCount: 4,
        },
      ],
    });
    expect(saved).toEqual({ savedCount: 1 });

    // Re-importing the same tweet ID is a no-op.
    const duplicateTweet = await t.mutation(
      internal.xBookmarks.saveImportedBookmark,
      {
        userId: aliceUserId,
        tweetId: "tweet-1",
        syncedAt: Date.now(),
        articles: [
          {
            url: "https://example.com/essay-1",
            title: "Essay One",
            bodyHtml: "Body of essay one",
            wordCount: 4,
          },
        ],
      },
    );
    expect(duplicateTweet).toEqual({ savedCount: 0 });

    // A different tweet linking the same already-saved URL records sync but reports 0 new saves.
    const duplicateUrl = await t.mutation(
      internal.xBookmarks.saveImportedBookmark,
      {
        userId: aliceUserId,
        tweetId: "tweet-2",
        syncedAt: Date.now(),
        articles: [
          {
            url: "https://example.com/essay-1",
            title: "Essay One",
            bodyHtml: "Body of essay one",
            wordCount: 4,
          },
        ],
      },
    );
    expect(duplicateUrl).toEqual({ savedCount: 0 });

    expect(
      await t.query(internal.xBookmarks.findSyncedTweetIds, {
        userId: aliceUserId,
        tweetIds: ["tweet-1", "tweet-2", "tweet-3"],
      }),
    ).toEqual(["tweet-1", "tweet-2"]);

    await t.mutation(internal.xBookmarks.finishSync, {
      userId: aliceUserId,
      expectedSyncingSince: firstStart.expectedSyncingSince,
      added: 1,
    });

    const savedArticles = await alice.query(api.articles.list, {});
    expect(savedArticles).toEqual([]);

    const bookmarks = await alice.query(api.articles.listBookmarks, {});
    expect(bookmarks).toHaveLength(1);
    expect(bookmarks[0]?.url).toBe("https://example.com/essay-1");

    const status = await alice.query(api.xBookmarks.status, {});
    expect(status?.lastSyncAdded).toBe(1);
    expect(status?.lastSyncedAt).toBeTypeOf("number");
    expect(status?.syncingSince).toBeUndefined();
  });

  test("disables automatic sync on auth failure and claims only due connections", async () => {
    vi.useFakeTimers();
    try {
      const t = convexTest(schema, modules);
      const alice = t.withIdentity({ subject: "alice" });
      const aliceUserId = await alice.run(async (ctx) => {
        const id = await ctx.auth.getUserIdentity();
        return id!.tokenIdentifier;
      });

      await t.mutation(internal.xBookmarks.saveConnection, {
        userId: aliceUserId,
        xUserId: "9003",
        xUsername: "alice_reads",
        encryptedAccessToken: "v1.enc.access.token",
        tokenExpiresAt: Date.now() + 3600_000,
        scope: "bookmark.read",
        scheduleInitialSync: false,
      });

      const start = await t.mutation(internal.xBookmarks.beginManualSync, {
        userId: aliceUserId,
      });
      if (start.status !== "started") throw new Error("expected started");

      await t.mutation(internal.xBookmarks.failSync, {
        userId: aliceUserId,
        expectedSyncingSince: start.expectedSyncingSince,
        error: "X authorization expired.",
        authFailed: true,
      });

      const afterAuthFail = await alice.query(api.xBookmarks.status, {});
      expect(afterAuthFail?.syncEnabled).toBe(false);
      expect(afterAuthFail?.lastError).toBe("X authorization expired.");

      // Disabled / null nextSyncAt connections are never claimed by cron.
      expect(await t.mutation(internal.xBookmarks.claimDue, {})).toBe(0);

      await t.mutation(internal.xBookmarks.deleteConnection, {
        userId: aliceUserId,
      });
      expect(await alice.query(api.xBookmarks.status, {})).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

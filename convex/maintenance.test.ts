/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

function asUser(t: ReturnType<typeof convexTest>, subject: string) {
  return t.withIdentity({
    issuer: "https://clerk.example.com",
    subject,
    tokenIdentifier: `https://clerk.example.com|${subject}`,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("articleBodies split and storage migration", () => {
  test("saves new article bodies in articleBodies, dual-reads legacy inline bodyHtml, and migrates batches", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const userId = "https://clerk.example.com|user_a";
    const userA = asUser(t, "user_a");

    // 1. New save writes to articleBodies and keeps articles.bodyHtml undefined.
    const savedId = await userA.mutation(api.articles.save, {
      url: "https://example.com/split",
      title: "Split Storage Article",
      source: "example.com",
      bodyHtml: "<p>Stored in articleBodies.</p>",
      wordCount: 4,
    });

    const rawNew = await t.run(async (ctx) => {
      const article = await ctx.db.get("articles", savedId);
      const bodyRow = await ctx.db
        .query("articleBodies")
        .withIndex("by_articleId", (q) => q.eq("articleId", savedId))
        .unique();
      return { article, bodyRow };
    });
    expect(rawNew.article?.bodyHtml).toBeUndefined();
    expect(rawNew.bodyRow?.bodyHtml).toBe("<p>Stored in articleBodies.</p>");

    const fetchedNew = await userA.query(api.articles.get, { id: savedId });
    expect(fetchedNew?.bodyHtml).toBe("<p>Stored in articleBodies.</p>");

    // 2. Legacy article with inline bodyHtml + undefined origin + legacy engagement row.
    const { legacyArticleId, legacyEngagementId } = await t.run(async (ctx) => {
      const articleId = await ctx.db.insert("articles", {
        userId,
        url: "https://blog.example.org/legacy-post",
        title: "Legacy Inline Article",
        bodyHtml: "<p>Legacy inline body.</p>",
        wordCount: 3,
      });
      const now = Date.now();
      const engagementId = await ctx.db.insert("engagement", {
        userId,
        articleId,
        firstOpenedAt: now,
        lastOpenedAt: now,
        openCount: 1,
        dwellMs: 90_000,
        maxProgress: 95,
        updatedAt: now,
      });
      return { legacyArticleId: articleId, legacyEngagementId: engagementId };
    });

    // Dual-read works before migration.
    const beforeMigration = await userA.query(api.articles.get, {
      id: legacyArticleId,
    });
    expect(beforeMigration?.bodyHtml).toBe("<p>Legacy inline body.</p>");

    // Run article migration batch.
    const articleMigration = await t.mutation(
      internal.maintenance.migrateArticleBodiesBatch,
      { cursor: null, numItems: 20, autoContinue: false },
    );
    expect(articleMigration.migratedBodies).toBe(1);
    expect(articleMigration.migratedOrigins).toBe(1);
    expect(articleMigration.isDone).toBe(true);

    const afterArticleMigration = await t.run(async (ctx) => {
      const article = await ctx.db.get("articles", legacyArticleId);
      const bodyRow = await ctx.db
        .query("articleBodies")
        .withIndex("by_articleId", (q) => q.eq("articleId", legacyArticleId))
        .unique();
      return { article, bodyRow };
    });
    expect(afterArticleMigration.article?.bodyHtml).toBeUndefined();
    expect(afterArticleMigration.article?.origin).toBe("saved");
    expect(afterArticleMigration.bodyRow?.bodyHtml).toBe(
      "<p>Legacy inline body.</p>",
    );

    // Run engagement host backfill.
    const engagementMigration = await t.mutation(
      internal.maintenance.migrateEngagementHostsBatch,
      { cursor: null, numItems: 20, autoContinue: false },
    );
    expect(engagementMigration.updated).toBe(1);
    expect(engagementMigration.isDone).toBe(true);

    const migratedEngagement = await t.run(async (ctx) =>
      ctx.db.get("engagement", legacyEngagementId),
    );
    expect(migratedEngagement?.host).toBe("blog.example.org");
    expect(migratedEngagement?.isBrief).toBe(false);

    // hostAffinityForUser computes affinity directly from denormalized engagement.
    const affinity = await t.query(internal.finds.hostAffinityForUser, {
      userId,
    });
    expect(affinity["blog.example.org"]).toBeGreaterThan(0);
  });

  test("finds.knownUrlsForUser skips brief and unlinked found articles", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const userId = "https://clerk.example.com|user_a";

    await t.run(async (ctx) => {
      await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/saved",
        title: "Saved",
        wordCount: 10,
        origin: "saved",
      });
      await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/bookmark",
        title: "Bookmark",
        wordCount: 10,
        origin: "bookmark",
      });
      await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/legacy",
        title: "Legacy",
        wordCount: 10,
      });
      await ctx.db.insert("articles", {
        userId,
        url: "urn:reader:brief:2026-01-01",
        title: "Brief",
        wordCount: 10,
        origin: "brief",
      });
      await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/orphan-found",
        title: "Orphan Found",
        wordCount: 10,
        origin: "found",
      });
      await ctx.db.insert("finds", {
        userId,
        url: "https://example.com/active-find",
        title: "Active Find",
        host: "example.com",
        status: "new",
      });
    });

    const known = await t.query(internal.finds.knownUrlsForUser, { userId });
    expect(known).toEqual(
      expect.arrayContaining([
        "https://example.com/saved",
        "https://example.com/bookmark",
        "https://example.com/legacy",
        "https://example.com/active-find",
      ]),
    );
    expect(known).not.toContain("urn:reader:brief:2026-01-01");
    expect(known).not.toContain("https://example.com/orphan-found");
  });
});

describe("enqueue-triggered indexing", () => {
  test("schedules startUserQueueIfIdle once when idle and coalesces subsequent enqueues", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");

    await userA.mutation(api.articles.save, {
      url: "https://example.com/first",
      title: "First",
      bodyHtml: "<p>One</p>",
      wordCount: 1,
    });

    const afterFirst = await t.run(async (ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const scheduledAfterFirst = afterFirst.filter((job) =>
      job.name.includes("startUserQueueIfIdle"),
    );
    expect(scheduledAfterFirst).toHaveLength(1);

    await userA.mutation(api.articles.save, {
      url: "https://example.com/second",
      title: "Second",
      bodyHtml: "<p>Two</p>",
      wordCount: 1,
    });

    const afterSecond = await t.run(async (ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    const scheduledAfterSecond = afterSecond.filter((job) =>
      job.name.includes("startUserQueueIfIdle"),
    );
    expect(scheduledAfterSecond).toHaveLength(1);
  });
});

describe("dev background cron gating", () => {
  test("defaults background crons off when ALLOW_DEV_CONTROLS=true and re-enables via mutation", async () => {
    vi.useFakeTimers();
    vi.stubEnv("ALLOW_DEV_CONTROLS", "true");
    const t = convexTest(schema, modules);
    const userId = "https://clerk.example.com|user_a";
    const userA = asUser(t, "user_a");

    const initialControl = await userA.query(
      api.maintenance.getDevBackgroundCronControl,
      {},
    );
    expect(initialControl).toEqual({ available: true, enabled: false });

    // Seed due preferences + pending search job + old found article.
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("preferences", {
        userId,
        topics: ["systems"],
        enabled: true,
        nextRunAt: now - 1_000,
      });
      const articleId = await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/old-found",
        title: "Old Found",
        wordCount: 10,
        origin: "found",
      });
      await ctx.db.insert("indexingJobs", {
        userId,
        sourceKey: `article:${articleId}`,
        targetKind: "article",
        articleId,
        status: "pending",
        attempts: 0,
        queuedAt: now - 10_000,
        updatedAt: now - 10_000,
      });
    });

    // While paused, background crons do nothing.
    await t.mutation(internal.settings.claimDue, {});
    await t.mutation(internal.searchIndex.claimDue, {});
    const prunedPaused = await t.mutation(
      internal.maintenance.pruneStaleFoundArticles,
      { now: now + 20 * 24 * 60 * 60 * 1000 },
    );
    expect(prunedPaused).toEqual({
      scanned: 0,
      deleted: 0,
      skipped: 0,
      isDone: true,
    });

    const scheduledPaused = await t.run(async (ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(scheduledPaused).toHaveLength(0);

    // Enable dev background crons via settings toggle.
    const updated = await userA.mutation(
      api.maintenance.setDevBackgroundCronEnabled,
      { enabled: true },
    );
    expect(updated).toEqual({ enabled: true });

    const controlAfter = await userA.query(
      api.maintenance.getDevBackgroundCronControl,
      {},
    );
    expect(controlAfter).toEqual({ available: true, enabled: true });

    const prunedEnabled = await t.mutation(
      internal.maintenance.pruneStaleFoundArticles,
      { now: now + 20 * 24 * 60 * 60 * 1000 },
    );
    expect(prunedEnabled.deleted).toBe(1);
  });

  test("rejects dev background cron toggle in production (ALLOW_DEV_CONTROLS unset)", async () => {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");

    const control = await userA.query(
      api.maintenance.getDevBackgroundCronControl,
      {},
    );
    expect(control).toEqual({ available: false, enabled: true });

    await expect(
      userA.mutation(api.maintenance.setDevBackgroundCronEnabled, {
        enabled: false,
      }),
    ).rejects.toThrow("Dev controls are disabled");
  });
});

describe("storage leak cleanup on artwork replacement", () => {
  test("deletes orphaned magazine cover and piece blobs when replaced or overwritten", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const userId = "https://clerk.example.com|user_a";
    const userA = asUser(t, "user_a");

    const { issueId } = await userA.mutation(
      api.magazine.requestIssueGeneration,
      {},
    );

    const [cover1, cover2, art1, art2] = await t.run(async (ctx) => {
      const ids: Id<"_storage">[] = [];
      for (let i = 0; i < 4; i += 1) {
        ids.push(await ctx.storage.store(new Blob([`blob-${i}`])));
      }
      return ids as [
        Id<"_storage">,
        Id<"_storage">,
        Id<"_storage">,
        Id<"_storage">,
      ];
    });

    await t.mutation(internal.magazine.saveCoverStorage, {
      issueId,
      storageId: cover1,
    });
    await t.mutation(internal.magazine.saveCoverStorage, {
      issueId,
      storageId: cover2,
    });

    const coverBlobs = await t.run(async (ctx) => ({
      oldMeta: await ctx.db.system.get("_storage", cover1),
      newMeta: await ctx.db.system.get("_storage", cover2),
    }));
    expect(coverBlobs.oldMeta).toBeNull();
    expect(coverBlobs.newMeta).not.toBeNull();

    await t.mutation(internal.magazine.savePieces, {
      issueId,
      userId,
      pieces: [
        {
          position: 0,
          slug: "piece-one",
          kind: "commissioned",
          title: "Piece One",
          bodyHtml: "<p>Body</p>",
          wordCount: 1,
        },
      ],
    });
    const pieceId = await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("magazinePieces")
        .withIndex("by_issue_and_position", (q) => q.eq("issueId", issueId))
        .collect();
      return rows[0]!._id;
    });

    await t.mutation(internal.magazine.savePieceArtStorage, {
      pieceId,
      storageId: art1,
    });
    await t.mutation(internal.magazine.savePieceArtStorage, {
      pieceId,
      storageId: art2,
    });

    const pieceBlobsAfterReplace = await t.run(async (ctx) => ({
      oldMeta: await ctx.db.system.get("_storage", art1),
      newMeta: await ctx.db.system.get("_storage", art2),
    }));
    expect(pieceBlobsAfterReplace.oldMeta).toBeNull();
    expect(pieceBlobsAfterReplace.newMeta).not.toBeNull();

    // Overwriting pieces deletes the previous piece's art2 blob too.
    await t.mutation(internal.magazine.savePieces, {
      issueId,
      userId,
      pieces: [
        {
          position: 0,
          slug: "piece-two",
          kind: "commissioned",
          title: "Piece Two",
          bodyHtml: "<p>New body</p>",
          wordCount: 2,
        },
      ],
    });
    const art2AfterOverwrite = await t.run(async (ctx) =>
      ctx.db.system.get("_storage", art2),
    );
    expect(art2AfterOverwrite).toBeNull();
  });

  test("deletes orphaned brief intro and plate blobs when saveBriefVisuals replaces them", async () => {
    const t = convexTest(schema, modules);
    const userId = "https://clerk.example.com|user_a";

    const { articleId, intro1, intro2, plateKeep, plateDrop } = await t.run(
      async (ctx) => {
        const i1 = await ctx.storage.store(new Blob(["intro-1"]));
        const i2 = await ctx.storage.store(new Blob(["intro-2"]));
        const pKeep = await ctx.storage.store(new Blob(["plate-keep"]));
        const pDrop = await ctx.storage.store(new Blob(["plate-drop"]));
        const id = await ctx.db.insert("articles", {
          userId,
          url: "urn:reader:brief:2026-01-01",
          title: "Research Brief",
          wordCount: 200,
          origin: "brief",
          introArtStorageId: i1,
          briefVisuals: [
            {
              kind: "plate",
              afterHeading: "Section 1",
              title: "Keep Plate",
              caption: "Kept",
              alt: "Kept alt",
              storageId: pKeep,
            },
            {
              kind: "plate",
              afterHeading: "Section 2",
              title: "Drop Plate",
              caption: "Dropped",
              alt: "Dropped alt",
              storageId: pDrop,
            },
          ],
        });
        return {
          articleId: id,
          intro1: i1,
          intro2: i2,
          plateKeep: pKeep,
          plateDrop: pDrop,
        };
      },
    );

    await t.mutation(internal.research.saveBriefVisuals, {
      userId,
      articleId,
      introArtStorageId: intro2,
      briefVisuals: [
        {
          kind: "plate",
          afterHeading: "Section 1",
          title: "Keep Plate",
          caption: "Kept",
          alt: "Kept alt",
          storageId: plateKeep,
        },
      ],
    });

    const blobs = await t.run(async (ctx) => ({
      intro1: await ctx.db.system.get("_storage", intro1),
      intro2: await ctx.db.system.get("_storage", intro2),
      plateKeep: await ctx.db.system.get("_storage", plateKeep),
      plateDrop: await ctx.db.system.get("_storage", plateDrop),
    }));
    expect(blobs.intro1).toBeNull();
    expect(blobs.plateDrop).toBeNull();
    expect(blobs.intro2).not.toBeNull();
    expect(blobs.plateKeep).not.toBeNull();
  });
});

describe("pruneStaleFoundArticles", () => {
  test("prunes stale untouched found articles and bodies while preserving finds rows and active items", async () => {
    const t = convexTest(schema, modules);
    const userId = "https://clerk.example.com|user_a";
    const createdAt = Date.now();
    const twentyDaysLater = createdAt + 20 * 24 * 60 * 60 * 1000;

    const seeded = await t.run(async (ctx) => {
      // 1. Stale untouched found article (should be deleted; its find keeps URL with articleId cleared).
      const pruneId = await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/stale-found",
        title: "Stale Found",
        wordCount: 50,
        origin: "found",
      });
      await ctx.db.insert("articleBodies", {
        articleId: pruneId,
        bodyHtml: "<p>Stale body</p>",
      });
      const pruneFindId = await ctx.db.insert("finds", {
        userId,
        url: "https://example.com/stale-found",
        title: "Stale Found",
        host: "example.com",
        articleId: pruneId,
        status: "new",
      });

      // 2. Highlighted found article (must be skipped).
      const highlightedId = await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/highlighted-found",
        title: "Highlighted Found",
        wordCount: 50,
        origin: "found",
      });
      await ctx.db.insert("highlights", {
        userId,
        articleId: highlightedId,
        quote: "Important quote",
        startOffset: 0,
        endOffset: 15,
        updatedAt: createdAt,
      });

      // 3. Recently engaged found article (must be skipped).
      const engagedId = await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/engaged-found",
        title: "Engaged Found",
        wordCount: 50,
        origin: "found",
      });
      const recentOpen = twentyDaysLater - 2 * 24 * 60 * 60 * 1000;
      await ctx.db.insert("engagement", {
        userId,
        articleId: engagedId,
        firstOpenedAt: recentOpen,
        lastOpenedAt: recentOpen,
        openCount: 1,
        dwellMs: 25_000,
        maxProgress: 60,
        updatedAt: recentOpen,
      });

      // 4. Saved article (never touched because origin !== "found").
      const savedId = await ctx.db.insert("articles", {
        userId,
        url: "https://example.com/saved-keep",
        title: "Saved Keep",
        wordCount: 50,
        origin: "saved",
      });

      return { pruneId, pruneFindId, highlightedId, engagedId, savedId };
    });

    // Running immediately (0 days elapsed) deletes nothing.
    const earlyRun = await t.mutation(
      internal.maintenance.pruneStaleFoundArticles,
      { now: createdAt + 2 * 24 * 60 * 60 * 1000 },
    );
    expect(earlyRun.deleted).toBe(0);

    // Running 20 days later deletes only the stale untouched found article.
    const lateRun = await t.mutation(
      internal.maintenance.pruneStaleFoundArticles,
      { now: twentyDaysLater },
    );
    expect(lateRun.deleted).toBe(1);
    expect(lateRun.skipped).toBe(2);

    const state = await t.run(async (ctx) => ({
      prunedArticle: await ctx.db.get("articles", seeded.pruneId),
      prunedBody: await ctx.db
        .query("articleBodies")
        .withIndex("by_articleId", (q) => q.eq("articleId", seeded.pruneId))
        .unique(),
      prunedFind: await ctx.db.get("finds", seeded.pruneFindId),
      highlightedArticle: await ctx.db.get("articles", seeded.highlightedId),
      engagedArticle: await ctx.db.get("articles", seeded.engagedId),
      savedArticle: await ctx.db.get("articles", seeded.savedId),
    }));

    expect(state.prunedArticle).toBeNull();
    expect(state.prunedBody).toBeNull();
    expect(state.prunedFind).not.toBeNull();
    expect(state.prunedFind?.articleId).toBeUndefined();
    expect(state.highlightedArticle).not.toBeNull();
    expect(state.engagedArticle).not.toBeNull();
    expect(state.savedArticle).not.toBeNull();
  });
});

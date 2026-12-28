/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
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

test("creates Issue 01 in Bauhaus style and deduplicates concurrent requests", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const userA = asUser(t, "user_a");

  const first = await userA.mutation(api.magazine.requestIssueGeneration, {});
  expect(first.issueNumber).toBe(1);

  const duplicate = await userA.mutation(
    api.magazine.requestIssueGeneration,
    {},
  );
  expect(duplicate.issueId).toBe(first.issueId);
  expect(duplicate.issueNumber).toBe(1);

  const loaded = await userA.query(api.magazine.getIssue, {});
  expect(loaded).not.toBeNull();
  expect(loaded?.issue.issueNumber).toBe(1);
  expect(loaded?.issue.artStyleSlug).toBe("bauhaus");
  expect(loaded?.issue.status).toBe("planning");
  vi.useRealTimers();
});

test("isolates issues strictly per user and saves ordered pieces", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const userA = asUser(t, "user_a");
  const userB = asUser(t, "user_b");

  const created = await userA.mutation(api.magazine.requestIssueGeneration, {});

  await t.mutation(internal.magazine.savePieces, {
    issueId: created.issueId,
    userId: "https://clerk.example.com|user_a",
    pieces: [
      {
        position: 0,
        slug: "first-essay",
        kind: "commissioned",
        title: "First Essay",
        bodyHtml: "Opening paragraph of the essay.",
        wordCount: 5,
      },
      {
        position: 1,
        slug: "saved-piece",
        kind: "saved",
        title: "Saved Piece",
        byline: "Clara Lindholm",
        sourceLabel: "Works in Progress",
        sourceUrl: "https://worksinprogress.co/story",
        bodyHtml: "<p>Body text.</p>",
        wordCount: 2,
      },
    ],
  });

  await t.mutation(internal.magazine.setIssueStatus, {
    issueId: created.issueId,
    status: "ready",
    title: "Form & Attention",
    printLetter: { title: "Where do you stop?", body: "A letter for this issue." },
  });

  const issueA = await userA.query(api.magazine.getIssue, { issueNumber: 1 });
  expect(issueA?.issue.title).toBe("Form & Attention");
  expect(issueA?.issue.printLetter?.title).toBe("Where do you stop?");
  expect(issueA?.pieces.map((p) => p.title)).toEqual([
    "First Essay",
    "Saved Piece",
  ]);

  // User B must not see User A's issue or regenerate its artwork.
  const issueB = await userB.query(api.magazine.getIssue, { issueNumber: 1 });
  expect(issueB).toBeNull();
  const listB = await userB.query(api.magazine.listIssues, {});
  expect(listB).toEqual([]);
  await expect(
    userB.mutation(api.magazine.regenerateIssueArtwork, {
      issueId: created.issueId,
    }),
  ).rejects.toThrow("Issue not found.");

  vi.useRealTimers();
});

test("prepareGenerationContext gathers saved articles, finds, and highlights", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const userA = asUser(t, "user_a");

  const articleId = await userA.mutation(api.articles.save, {
    url: "https://example.com/craft",
    title: "On Craft and Instruments",
    author: "Ada",
    source: "example.com",
    bodyHtml: "<p>Thoughtful essay about craft.</p>",
    wordCount: 400,
  });

  const created = await userA.mutation(api.magazine.requestIssueGeneration, {});
  const context = await t.query(internal.magazine.prepareGenerationContext, {
    issueId: created.issueId,
  });

  expect(context).not.toBeNull();
  expect(context?.artStyleSlug).toBe("bauhaus");
  expect(context?.articles.some((a) => a._id === articleId)).toBe(true);

  vi.useRealTimers();
});

test("prepareGenerationContext balances origins so a burst of found articles does not drown out saved reading and returns recentPieceTitles", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));
  const t = convexTest(schema, modules);
  const userA = asUser(t, "user_a");
  const userId = "https://clerk.example.com|user_a";

  // Seed an earlier issue with a commissioned essay so recentPieceTitles is populated.
  const prevIssue = await userA.mutation(api.magazine.requestIssueGeneration, {});
  await t.mutation(internal.magazine.savePieces, {
    issueId: prevIssue.issueId,
    userId,
    pieces: [
      {
        position: 0,
        slug: "prior-essay",
        kind: "commissioned",
        title: "Prior Commissioned Essay",
        bodyHtml: "<p>Essay body.</p>",
        wordCount: 2,
      },
      {
        position: 1,
        slug: "marginalia",
        kind: "marginalia",
        title: "Marginalia",
        bodyHtml: "",
        wordCount: 0,
      },
    ],
  });
  await t.mutation(internal.magazine.setIssueStatus, {
    issueId: prevIssue.issueId,
    status: "ready",
    title: "Earlier Edition",
  });

  // Insert older saved, legacy saved, bookmark, and brief articles FIRST, then 25 newer found articles.
  await t.run(async (ctx) => {
    for (let i = 0; i < 6; i += 1) {
      await ctx.db.insert("articles", {
        userId,
        url: `https://saved.example/${i}`,
        title: `Saved Article ${i}`,
        bodyHtml: "<p>Saved body</p>",
        wordCount: 300,
        origin: i === 0 ? undefined : "saved",
      });
    }
    for (let i = 0; i < 6; i += 1) {
      await ctx.db.insert("articles", {
        userId,
        url: `https://bookmark.example/${i}`,
        title: `Bookmark Article ${i}`,
        bodyHtml: "<p>Bookmark body</p>",
        wordCount: 300,
        origin: "bookmark",
      });
    }
    for (let i = 0; i < 4; i += 1) {
      await ctx.db.insert("articles", {
        userId,
        url: `urn:reader:brief:${i}`,
        title: `Research Brief ${i}`,
        bodyHtml: "<p>Brief body</p>",
        wordCount: 600,
        origin: "brief",
      });
    }
    for (let i = 0; i < 25; i += 1) {
      await ctx.db.insert("articles", {
        userId,
        url: `https://found.example/${i}`,
        title: `Found Article ${i}`,
        bodyHtml: "<p>Found body</p>",
        wordCount: 400,
        origin: "found",
      });
    }
  });

  const nextIssue = await userA.mutation(api.magazine.requestIssueGeneration, {});
  const context = await t.query(internal.magazine.prepareGenerationContext, {
    issueId: nextIssue.issueId,
  });

  expect(context).not.toBeNull();
  expect(context?.articles).toHaveLength(24);
  const byOrigin = {
    saved: context!.articles.filter((a) => !a.origin || a.origin === "saved").length,
    bookmark: context!.articles.filter((a) => a.origin === "bookmark").length,
    found: context!.articles.filter((a) => a.origin === "found").length,
    brief: context!.articles.filter((a) => a.origin === "brief").length,
  };
  expect(byOrigin.saved).toBe(6);
  expect(byOrigin.bookmark).toBe(6);
  expect(byOrigin.brief).toBe(4);
  expect(byOrigin.found).toBe(8);
  expect(context?.recentPieceTitles).toEqual(["Prior Commissioned Essay"]);

  vi.useRealTimers();
});

test("dev magazine cron control is blocked without ALLOW_DEV_CONTROLS and ignored in prod", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T07:00:00Z")); // Friday 07:00 UTC
  vi.stubEnv("ALLOW_DEV_CONTROLS", "");
  try {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");

    await expect(t.query(api.magazine.getDevCronControl, {})).rejects.toThrow(
      "Not authenticated",
    );
    await expect(
      t.mutation(api.magazine.setDevCronEnabled, { enabled: false }),
    ).rejects.toThrow("Not authenticated");

    expect(await userA.query(api.magazine.getDevCronControl, {})).toEqual({
      available: false,
      enabled: true,
    });
    await expect(
      userA.mutation(api.magazine.setDevCronEnabled, { enabled: false }),
    ).rejects.toThrow("Dev controls are disabled on this deployment.");

    // Even if a disabled setting row exists, prod ignores it during Friday cron.
    await t.run(async (ctx) => {
      await ctx.db.insert("deploymentSettings", {
        key: "weekly_magazine_cron",
        enabled: false,
        updatedAt: Date.now(),
      });
      await ctx.db.insert("preferences", {
        userId: "https://clerk.example.com|user_a",
        topics: ["AI"],
        enabled: true,
        nextRunAt: null,
      });
    });

    await t.mutation(internal.magazine.claimFridayDue, {});
    const issues = await userA.query(api.magazine.listIssues, {});
    expect(issues).toHaveLength(1);
    expect(issues[0]?.weekKey).toBe("2026-W52");
  } finally {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});

test("dev magazine cron control pauses Friday cron across all users while allowing manual generation", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T07:00:00Z")); // Friday 07:00 UTC
  vi.stubEnv("ALLOW_DEV_CONTROLS", "true");
  try {
    const t = convexTest(schema, modules);
    const userA = asUser(t, "user_a");
    const userB = asUser(t, "user_b");

    await t.run(async (ctx) => {
      await ctx.db.insert("preferences", {
        userId: "https://clerk.example.com|user_a",
        topics: ["AI"],
        enabled: false,
        nextRunAt: null,
      });
      await ctx.db.insert("preferences", {
        userId: "https://clerk.example.com|user_b",
        topics: ["TypeScript"],
        enabled: true,
        nextRunAt: null,
      });
    });

    expect(await userA.query(api.magazine.getDevCronControl, {})).toEqual({
      available: true,
      enabled: true,
    });

    // Disable automatic Friday generation for the whole dev deployment.
    expect(
      await userA.mutation(api.magazine.setDevCronEnabled, { enabled: false }),
    ).toEqual({ enabled: false });
    expect(await userB.query(api.magazine.getDevCronControl, {})).toEqual({
      available: true,
      enabled: false,
    });

    // Friday cron skips all users while disabled.
    await t.mutation(internal.magazine.claimFridayDue, {});
    expect(await userA.query(api.magazine.listIssues, {})).toEqual([]);
    expect(await userB.query(api.magazine.listIssues, {})).toEqual([]);

    // Manual generation still works when the cron is paused.
    const manual = await userA.mutation(api.magazine.requestIssueGeneration, {});
    expect(manual.issueNumber).toBe(1);
    await t.mutation(internal.magazine.setIssueStatus, {
      issueId: manual.issueId,
      status: "ready",
      title: "Manual Edition",
    });

    // Re-enabling restores Friday cron for all users in the deployment.
    expect(
      await userA.mutation(api.magazine.setDevCronEnabled, { enabled: true }),
    ).toEqual({ enabled: true });
    await t.mutation(internal.magazine.claimFridayDue, {});

    const issuesA = await userA.query(api.magazine.listIssues, {});
    const issuesB = await userB.query(api.magazine.listIssues, {});
    expect(issuesA.some((item) => item.weekKey === "2026-W52")).toBe(true);
    expect(issuesB.some((item) => item.weekKey === "2026-W52")).toBe(true);
  } finally {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});

test("manual print preparation and piece printRole curation enforce per-user ownership and persist graphics", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const userA = asUser(t, "user_a");
  const userB = asUser(t, "user_b");
  const userIdA = "https://clerk.example.com|user_a";

  const created = await userA.mutation(api.magazine.requestIssueGeneration, {});
  await t.mutation(internal.magazine.savePieces, {
    issueId: created.issueId,
    userId: userIdA,
    pieces: [
      {
        position: 0,
        slug: "deep-essay",
        kind: "commissioned",
        title: "On Finite Media",
        bodyHtml: "<p>Long form essay body.</p>",
        wordCount: 1200,
        printRole: "feature",
        printDeck: "Why bounded reading changes attention.",
        pullQuote: "Finite pages create calm focus.",
        graphic: {
          kind: "metrics",
          title: "Print Specs",
          items: [
            { value: "A5", label: "Trim size" },
            { value: "3mm", label: "Bleed" },
          ],
        },
      },
      {
        position: 1,
        slug: "quick-link",
        kind: "bookmark",
        title: "Quick Note",
        bodyHtml: "<p>Short note.</p>",
        wordCount: 220,
        printRole: "dispatch",
      },
    ],
  });

  const loaded = await userA.query(api.magazine.getIssue, { issueNumber: 1 });
  expect(loaded?.pieces[0]?.printRole).toBe("feature");
  expect(loaded?.pieces[0]?.graphic?.kind).toBe("metrics");
  const quickPieceId = loaded!.pieces[1]!._id;

  // User A can update a piece's printRole; User B is denied.
  await userA.mutation(api.magazine.updatePiecePrintRole, {
    pieceId: quickPieceId,
    printRole: "feature",
  });
  await expect(
    userB.mutation(api.magazine.updatePiecePrintRole, {
      pieceId: quickPieceId,
      printRole: "digital_only",
    }),
  ).rejects.toThrow("Piece not found.");

  // User A can trigger manual print preparation; User B is denied.
  await userA.mutation(api.magazine.preparePrintEdition, {
    issueId: created.issueId,
  });
  await expect(
    userB.mutation(api.magazine.preparePrintEdition, {
      issueId: created.issueId,
    }),
  ).rejects.toThrow("Issue not found.");

  const updated = await userA.query(api.magazine.getIssue, { issueNumber: 1 });
  expect(updated?.issue.printStatus).toBe("preparing");
  expect(updated?.pieces[1]?.printRole).toBe("feature");

  vi.useRealTimers();
});

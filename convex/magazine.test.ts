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
  });

  const issueA = await userA.query(api.magazine.getIssue, { issueNumber: 1 });
  expect(issueA?.issue.title).toBe("Form & Attention");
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

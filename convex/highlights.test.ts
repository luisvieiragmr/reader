/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");

const sampleArticle = {
  url: "https://example.com/essay",
  title: "Quiet Reading",
  author: "A. Reader",
  source: "Example Journal",
  bodyHtml: "<p>The quiet room makes it easier to think clearly and remember what matters.</p>",
  wordCount: 13,
};

describe("highlights", () => {
  test("creates, lists, updates, and removes highlights with per-user isolation", async () => {
    const t = convexTest(schema, modules);
    const issuer = "https://clerk.example.com";
    const userA = t.withIdentity({
      issuer,
      subject: "user_a",
      tokenIdentifier: `${issuer}|user_a`,
    });
    const userB = t.withIdentity({
      issuer,
      subject: "user_b",
      tokenIdentifier: `${issuer}|user_b`,
    });

    await expect(t.query(api.highlights.list, {})).rejects.toThrow("Not authenticated");

    const articleId = await userA.mutation(api.articles.save, sampleArticle);

    // Other user cannot create a highlight on userA's article.
    await expect(
      userB.mutation(api.highlights.create, {
        articleId,
        quote: "quiet room",
        startOffset: 4,
        endOffset: 14,
      }),
    ).rejects.toThrow("Article not found");

    const second = await userA.mutation(api.highlights.create, {
      articleId,
      quote: "remember what matters",
      prefix: "think clearly and ",
      suffix: ".",
      startOffset: 49,
      endOffset: 70,
      color: "blue",
    });

    const first = await userA.mutation(api.highlights.create, {
      articleId,
      quote: "The quiet room",
      suffix: " makes it easier",
      startOffset: 0,
      endOffset: 14,
    });

    expect(first.color).toBe("yellow");
    expect(second.color).toBe("blue");

    // listByArticle sorts by document offset ascending.
    const byArticle = await userA.query(api.highlights.listByArticle, { articleId });
    expect(byArticle.map((h) => h._id)).toEqual([first._id, second._id]);
    expect(await userB.query(api.highlights.listByArticle, { articleId })).toEqual([]);

    // list returns newest-first with article metadata hydrated.
    const all = await userA.query(api.highlights.list, {});
    expect(all).toHaveLength(2);
    expect(all[0]?._id).toBe(first._id);
    expect(all[0]?.articleTitle).toBe("Quiet Reading");
    expect(all[0]?.articleUrl).toBe("https://example.com/essay");
    expect(all[0]?.articleSource).toBe("Example Journal");
    expect(all[1]?._id).toBe(second._id);
    expect(await userB.query(api.highlights.list, {})).toEqual([]);

    // Deduplicates identical span and updates color instead of creating duplicate row.
    const deduped = await userA.mutation(api.highlights.create, {
      articleId,
      quote: "The quiet room",
      startOffset: 0,
      endOffset: 14,
      color: "green",
    });
    expect(deduped._id).toBe(first._id);
    expect(deduped.color).toBe("green");
    expect(await userA.query(api.highlights.listByArticle, { articleId })).toHaveLength(2);

    // Other user cannot update or delete userA's highlight.
    await expect(
      userB.mutation(api.highlights.update, { id: first._id, color: "pink" }),
    ).rejects.toThrow("Highlight not found");
    await userB.mutation(api.highlights.remove, { id: first._id });
    expect(await userA.query(api.highlights.listByArticle, { articleId })).toHaveLength(2);

    // Owner can change color.
    const recolored = await userA.mutation(api.highlights.update, {
      id: first._id,
      color: "pink",
    });
    expect(recolored.color).toBe("pink");

    // Owner can delete.
    await userA.mutation(api.highlights.remove, { id: first._id });
    expect((await userA.query(api.highlights.listByArticle, { articleId })).map((h) => h._id)).toEqual([
      second._id,
    ]);
  });

  test("rejects empty quotes and invalid offset ranges", async () => {
    const t = convexTest(schema, modules);
    const user = t.withIdentity({
      issuer: "https://clerk.example.com",
      subject: "user_a",
      tokenIdentifier: "https://clerk.example.com|user_a",
    });
    const articleId = await user.mutation(api.articles.save, sampleArticle);

    const exact = await user.mutation(api.highlights.create, {
      articleId,
      quote: " quiet ",
      startOffset: 3,
      endOffset: 10,
    });
    expect(exact.quote).toBe(" quiet ");

    await expect(
      user.mutation(api.highlights.create, {
        articleId,
        quote: "   ",
        startOffset: 0,
        endOffset: 3,
      }),
    ).rejects.toThrow("Highlight text cannot be empty.");

    await expect(
      user.mutation(api.highlights.create, {
        articleId,
        quote: "quiet",
        startOffset: 10,
        endOffset: 10,
      }),
    ).rejects.toThrow("Invalid highlight range.");

    await expect(
      user.mutation(api.highlights.create, {
        articleId,
        quote: "quiet",
        startOffset: -1,
        endOffset: 5,
      }),
    ).rejects.toThrow("Invalid highlight range.");
  });

  test("supports magazine piece highlights, syncs article-backed pieces, and isolates users", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const issuer = "https://clerk.example.com";
    const userA = t.withIdentity({
      issuer,
      subject: "user_a",
      tokenIdentifier: `${issuer}|user_a`,
    });
    const userB = t.withIdentity({
      issuer,
      subject: "user_b",
      tokenIdentifier: `${issuer}|user_b`,
    });

    const articleId = await userA.mutation(api.articles.save, sampleArticle);
    const issue = await userA.mutation(api.magazine.requestIssueGeneration, {});

    await t.mutation(internal.magazine.savePieces, {
      issueId: issue.issueId,
      userId: `${issuer}|user_a`,
      pieces: [
        {
          position: 0,
          slug: "commissioned-essay",
          kind: "commissioned",
          title: "Weekend Essay on Craft",
          bodyHtml: "Careful tools invite careful thought over time.",
          wordCount: 7,
        },
        {
          position: 1,
          slug: "saved-piece",
          kind: "saved",
          articleId,
          title: sampleArticle.title,
          byline: sampleArticle.author,
          sourceLabel: sampleArticle.source,
          sourceUrl: sampleArticle.url,
          bodyHtml: sampleArticle.bodyHtml,
          wordCount: sampleArticle.wordCount,
        },
        {
          position: 2,
          slug: "marginalia",
          kind: "marginalia",
          title: "Marginalia",
          bodyHtml: "",
          wordCount: 4,
          highlights: [
            {
              quote: "Already highlighted passage",
              articleTitle: "Old Article",
            },
          ],
        },
      ],
    });

    const loadedIssue = await userA.query(api.magazine.getIssue, {
      issueNumber: issue.issueNumber,
    });
    const commissioned = loadedIssue!.pieces.find(
      (p) => p.kind === "commissioned",
    )!;
    const savedPiece = loadedIssue!.pieces.find((p) => p.kind === "saved")!;
    const marginalia = loadedIssue!.pieces.find(
      (p) => p.kind === "marginalia",
    )!;

    // Cannot highlight marginalia or another user's magazine piece.
    await expect(
      userA.mutation(api.highlights.createForMagazinePiece, {
        pieceId: marginalia._id,
        quote: "Already highlighted",
        startOffset: 0,
        endOffset: 19,
      }),
    ).rejects.toThrow("Magazine piece not found");

    await expect(
      userB.mutation(api.highlights.createForMagazinePiece, {
        pieceId: commissioned._id,
        quote: "Careful tools",
        startOffset: 0,
        endOffset: 13,
      }),
    ).rejects.toThrow("Magazine piece not found");

    // Highlight created on commissioned piece (no articleId).
    const commissionedHl = await userA.mutation(
      api.highlights.createForMagazinePiece,
      {
        pieceId: commissioned._id,
        quote: "Careful tools invite careful thought",
        startOffset: 0,
        endOffset: 36,
        color: "green",
      },
    );
    expect(commissionedHl.magazinePieceId).toBe(commissioned._id);
    expect(commissionedHl.articleId).toBeUndefined();
    expect(commissionedHl.color).toBe("green");

    // Deduplicates identical span on commissioned piece and updates color.
    const commissionedDeduped = await userA.mutation(
      api.highlights.createForMagazinePiece,
      {
        pieceId: commissioned._id,
        quote: "Careful tools invite careful thought",
        startOffset: 0,
        endOffset: 36,
        color: "pink",
      },
    );
    expect(commissionedDeduped._id).toBe(commissionedHl._id);
    expect(commissionedDeduped.color).toBe("pink");

    // Highlight created on article-backed magazine piece syncs to article highlights.
    const syncedHl = await userA.mutation(
      api.highlights.createForMagazinePiece,
      {
        pieceId: savedPiece._id,
        quote: "The quiet room",
        startOffset: 0,
        endOffset: 14,
        color: "blue",
      },
    );
    expect(syncedHl.articleId).toBe(articleId);
    expect(syncedHl.magazinePieceId).toBeUndefined();

    // Highlight created via article reader also appears in magazine issue query.
    const readerHl = await userA.mutation(api.highlights.create, {
      articleId,
      quote: "think clearly",
      startOffset: 31,
      endOffset: 44,
      color: "yellow",
    });

    const byIssue = await userA.query(api.highlights.listByMagazineIssue, {
      issueId: issue.issueId,
    });
    expect(byIssue).toHaveLength(2); // marginalia excluded
    expect(
      byIssue.find((entry) => entry.pieceId === commissioned._id)?.highlights.map(
        (h) => h._id,
      ),
    ).toEqual([commissionedHl._id]);
    expect(
      byIssue.find((entry) => entry.pieceId === savedPiece._id)?.highlights.map(
        (h) => h._id,
      ),
    ).toEqual([syncedHl._id, readerHl._id]);

    // User B cannot read User A's magazine highlights.
    expect(
      await userB.query(api.highlights.listByMagazineIssue, {
        issueId: issue.issueId,
      }),
    ).toEqual([]);

    // Saved highlights list includes commissioned magazine highlight with issue metadata.
    const savedList = await userA.query(api.highlights.list, {});
    const savedCommissioned = savedList.find(
      (item) => item._id === commissionedHl._id,
    );
    expect(savedCommissioned).toMatchObject({
      magazinePieceId: commissioned._id,
      magazineIssueNumber: issue.issueNumber,
      magazinePieceSlug: "commissioned-essay",
      articleTitle: "Weekend Essay on Craft",
      articleSource: "Queue Issue 01",
      color: "pink",
    });

    // Future magazine generation context handles magazine-piece highlights safely.
    const nextIssue = await userA.mutation(api.magazine.requestIssueGeneration, {});
    const context = await t.query(internal.magazine.prepareGenerationContext, {
      issueId: nextIssue.issueId,
    });
    expect(
      context?.highlights.some(
        (h) =>
          h.quote === "Careful tools invite careful thought" &&
          h.articleTitle === "Weekend Essay on Craft",
      ),
    ).toBe(true);

    vi.useRealTimers();
  });
});

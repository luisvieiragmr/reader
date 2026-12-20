/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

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
});

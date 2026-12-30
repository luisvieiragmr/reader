import { describe, expect, test } from "vitest";
import {
  canBookmarkArticle,
  isArticleBookmarked,
  isBriefArticle,
} from "./reader-bookmark";

describe("reader bookmark state helpers", () => {
  test("finds opened in reader start unbookmarked and can be bookmarked", () => {
    const findArticle = {
      url: "https://example.com/found-story",
      origin: "found" as const,
    };
    expect(isArticleBookmarked(findArticle)).toBe(false);
    expect(canBookmarkArticle(findArticle)).toBe(true);
    expect(isBriefArticle(findArticle)).toBe(false);
  });

  test("saved, legacy, and X bookmark articles start bookmarked", () => {
    expect(
      isArticleBookmarked({
        url: "https://example.com/saved",
        origin: "saved",
      }),
    ).toBe(true);
    expect(
      isArticleBookmarked({
        url: "https://example.com/legacy",
        origin: undefined,
      }),
    ).toBe(true);
    expect(
      isArticleBookmarked({
        url: "https://x.com/user/status/1",
        origin: "bookmark",
      }),
    ).toBe(true);
    expect(
      canBookmarkArticle({
        url: "https://example.com/saved",
        origin: "saved",
      }),
    ).toBe(true);
  });

  test("briefs and missing articles cannot be bookmarked", () => {
    const brief = {
      url: "urn:reader:brief:2026-12-29-1",
      origin: "brief" as const,
    };
    expect(isBriefArticle(brief)).toBe(true);
    expect(isArticleBookmarked(brief)).toBe(false);
    expect(canBookmarkArticle(brief)).toBe(false);

    expect(
      canBookmarkArticle(
        { url: "https://example.com/something", origin: "saved" },
        { subject: "Topic", supportArticles: [] },
      ),
    ).toBe(false);

    expect(isArticleBookmarked(null)).toBe(false);
    expect(canBookmarkArticle(null)).toBe(false);
  });
});

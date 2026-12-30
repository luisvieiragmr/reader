import { describe, expect, test } from "vitest";
import type { RelatedDocument } from "@/lib/reader-api";
import {
  filterRelatedDocuments,
  relatedCollectionLabel,
  relatedDocumentHref,
  relatedItemToReadingArticle,
} from "./related-articles";

function makeRelated(overrides: Partial<RelatedDocument> = {}): RelatedDocument {
  return {
    sourceKey: "article:a1",
    collection: "saved",
    articleId: "a1",
    title: "SQLite WAL Architecture",
    sourceLabel: "sqlite.org",
    score: 0.82,
    ...overrides,
  };
}

describe("relatedDocumentHref", () => {
  test("links articles to /read/[id] and magazine pieces to /magazine/[issue]#slug", () => {
    expect(relatedDocumentHref(makeRelated({ articleId: "art_1" }))).toBe(
      "/read/art_1",
    );
    expect(
      relatedDocumentHref(
        makeRelated({
          sourceKey: "magazinePiece:mp_1",
          collection: "magazine",
          articleId: undefined,
          magazinePieceId: "mp_1",
          magazineIssueNumber: 4,
          magazinePieceSlug: "marginalia-note",
        }),
      ),
    ).toBe("/magazine/4#marginalia-note");
    expect(
      relatedDocumentHref(
        makeRelated({
          sourceKey: "magazinePiece:mp_2",
          collection: "magazine",
          articleId: undefined,
          magazineIssueNumber: 2,
          magazinePieceSlug: undefined,
        }),
      ),
    ).toBe("/magazine/2");
    expect(
      relatedDocumentHref(
        makeRelated({
          sourceKey: "orphan:1",
          articleId: undefined,
          magazineIssueNumber: undefined,
        }),
      ),
    ).toBeNull();
  });
});

describe("filterRelatedDocuments", () => {
  test("excludes current/provenance article ids, drops unnavigable items, deduplicates, and caps limit", () => {
    const items: RelatedDocument[] = [
      makeRelated({ sourceKey: "article:self", articleId: "self", title: "Self" }),
      makeRelated({
        sourceKey: "article:prov",
        articleId: "prov",
        title: "Already in Brief Provenance",
      }),
      makeRelated({
        sourceKey: "article:a1",
        articleId: "a1",
        title: "First Match",
      }),
      makeRelated({
        sourceKey: "article:a1-dup",
        articleId: "a1",
        title: "Duplicate Href",
      }),
      makeRelated({
        sourceKey: "broken:1",
        articleId: undefined,
        magazineIssueNumber: undefined,
        title: "Unnavigable",
      }),
      makeRelated({
        sourceKey: "magazinePiece:mp_1",
        collection: "magazine",
        articleId: undefined,
        magazinePieceId: "mp_1",
        magazineIssueNumber: 3,
        magazinePieceSlug: "feature-1",
        title: "Magazine Feature",
      }),
      makeRelated({
        sourceKey: "article:a2",
        collection: "brief",
        articleId: "a2",
        title: "Third Match (trimmed by limit)",
      }),
    ];

    const filtered = filterRelatedDocuments(items, {
      excludeArticleIds: ["self", "prov"],
      limit: 2,
    });

    expect(filtered.map((item) => ({ title: item.title, href: item.href }))).toEqual([
      { title: "First Match", href: "/read/a1" },
      { title: "Magazine Feature", href: "/magazine/3#feature-1" },
    ]);
  });

  test("maps collections to concise display labels", () => {
    expect(relatedCollectionLabel("saved")).toBe("Saved");
    expect(relatedCollectionLabel("bookmark")).toBe("X Bookmark");
    expect(relatedCollectionLabel("brief")).toBe("Brief");
    expect(relatedCollectionLabel("magazine")).toBe("Magazine");
    expect(relatedCollectionLabel("highlight")).toBe("Highlight");
  });
});

describe("relatedItemToReadingArticle", () => {
  test("maps saved articles to the same ReadingArticle shape used on Home", () => {
    expect(
      relatedItemToReadingArticle({
        ...makeRelated({
          articleId: "a1",
          url: "https://www.sqlite.org/wal.html",
          sourceLabel: "SQLite Docs",
          author: "D. Richard Hipp",
          imageUrl: "https://sqlite.org/cover.png",
          publishedAt: 1_735_000_000_000,
          wordCount: 1100,
        }),
        href: "/read/a1",
      }),
    ).toEqual({
      title: "SQLite WAL Architecture",
      href: "/read/a1",
      url: "https://www.sqlite.org/wal.html",
      saved: true,
      source: "sqlite.org",
      host: "sqlite.org",
      imageUrl: "https://sqlite.org/cover.png",
      publishedAt: 1_735_000_000_000,
      wordCount: 1100,
    });
  });

  test("maps research briefs with brief format label and no synthetic host", () => {
    expect(
      relatedItemToReadingArticle({
        ...makeRelated({
          sourceKey: "article:b1",
          collection: "brief",
          articleId: "b1",
          title: "Storage Engines Under Replication",
          sourceLabel: "Research Brief",
          url: "urn:reader:brief:123",
          briefFormat: "deep_dive",
          imageUrl: "https://convex.site/api/storage/brief-art",
          publishedAt: 1_735_100_000_000,
          wordCount: 1800,
        }),
        href: "/read/b1",
      }),
    ).toEqual({
      title: "Storage Engines Under Replication",
      href: "/read/b1",
      url: "urn:reader:brief:123",
      saved: true,
      source: "Research Brief · Deep dive",
      host: undefined,
      imageUrl: "https://convex.site/api/storage/brief-art",
      publishedAt: 1_735_100_000_000,
      wordCount: 1800,
    });
  });

  test("maps magazine pieces using issue source label and artwork", () => {
    expect(
      relatedItemToReadingArticle({
        ...makeRelated({
          sourceKey: "magazinePiece:mp_1",
          collection: "magazine",
          articleId: undefined,
          magazinePieceId: "mp_1",
          magazineIssueNumber: 4,
          magazinePieceSlug: "lead-essay",
          title: "Quiet Software",
          sourceLabel: "Queue Issue 04",
          imageUrl: "https://convex.site/api/storage/piece-art",
          publishedAt: 1_735_200_000_000,
          wordCount: 1320,
        }),
        href: "/magazine/4#lead-essay",
      }),
    ).toEqual({
      title: "Quiet Software",
      href: "/magazine/4#lead-essay",
      url: undefined,
      saved: true,
      source: "Queue Issue 04",
      host: undefined,
      imageUrl: "https://convex.site/api/storage/piece-art",
      publishedAt: 1_735_200_000_000,
      wordCount: 1320,
    });
  });

  test("falls back gracefully when optional metadata is missing", () => {
    expect(
      relatedItemToReadingArticle({
        ...makeRelated({
          collection: "bookmark",
          sourceLabel: undefined,
          url: undefined,
        }),
        href: "/read/a1",
      }),
    ).toEqual({
      title: "SQLite WAL Architecture",
      href: "/read/a1",
      url: undefined,
      saved: true,
      source: "X Bookmark",
      host: undefined,
      imageUrl: undefined,
      publishedAt: undefined,
      wordCount: undefined,
    });
  });
});

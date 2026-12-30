import { describe, expect, test } from "vitest";
import type { RelatedDocument } from "@/lib/reader-api";
import {
  filterRelatedDocuments,
  relatedCollectionLabel,
  relatedDocumentHref,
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

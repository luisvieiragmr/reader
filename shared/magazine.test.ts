import { describe, expect, test } from "vitest";
import {
  buildArticlePlatePrompt,
  buildCoverPrompt,
  MAX_ARTICLE_PLATES,
  selectPiecesForArtwork,
} from "./magazine-art";
import {
  formatIssueDateLabel,
  isoWeekKey,
  slugifyPieceTitle,
} from "./magazine-curation";
import {
  DEFAULT_MAGAZINE_STYLE_SLUG,
  getMagazineArtStyle,
  MAGAZINE_ART_STYLES,
  selectIssueArtStyle,
} from "./magazine-styles";

describe("magazine art styles", () => {
  test("inaugurates Issue 01 in Bauhaus style", () => {
    const style = selectIssueArtStyle({
      issueNumber: 1,
      recentStyleSlugs: [],
    });
    expect(style.slug).toBe(DEFAULT_MAGAZINE_STYLE_SLUG);
    expect(style.slug).toBe("bauhaus");
    expect(style.coverInk).toBe("dark");
  });

  test("rotates to an unseen style on subsequent issues", () => {
    const issue2 = selectIssueArtStyle({
      issueNumber: 2,
      recentStyleSlugs: ["bauhaus"],
    });
    expect(issue2.slug).not.toBe("bauhaus");

    const allSlugs = MAGAZINE_ART_STYLES.map((s) => s.slug);
    const issue3 = selectIssueArtStyle({
      issueNumber: 3,
      recentStyleSlugs: [allSlugs[1], allSlugs[0]],
    });
    expect(issue3.slug).toBe(allSlugs[2]);
  });

  test("respects an explicit style override", () => {
    const style = selectIssueArtStyle({
      issueNumber: 5,
      recentStyleSlugs: ["bauhaus"],
      requestedStyleSlug: "bauhaus",
    });
    expect(style.slug).toBe("bauhaus");
  });
});

describe("magazine prompts and helpers", () => {
  test("builds Bauhaus cover and reference-backed article plate prompts", () => {
    const bauhaus = getMagazineArtStyle("bauhaus");
    const coverPrompt = buildCoverPrompt({
      style: bauhaus,
      themeTitle: "Form & Attention",
      visualBrief: "Intersecting vermilion circle and cobalt architectural arch",
    });
    expect(coverPrompt).toContain("Bauhaus Geometric Print");
    expect(coverPrompt).toContain("Form & Attention");
    expect(coverPrompt).toContain("zero text");

    const platePrompt = buildArticlePlatePrompt({
      style: bauhaus,
      articleTitle: "Why Cities Forget How to Hear",
      visualBrief: "Concentric acoustic arcs intersecting a vertical column",
      hasCoverReference: true,
    });
    expect(platePrompt).toContain("attached issue cover reference image");
    expect(platePrompt).toContain("Why Cities Forget How to Hear");
  });

  test("computes ISO week key, date label, and safe slugs", () => {
    const friday = Date.UTC(2026, 11, 18, 8, 0, 0);
    expect(isoWeekKey(friday)).toBe("2026-W51");
    expect(formatIssueDateLabel(friday)).toBe("Friday, December 18");
    expect(slugifyPieceTitle("Why Cities Forget How to Hear?", "fallback")).toBe(
      "why-cities-forget-how-to-hear",
    );
    expect(slugifyPieceTitle("!!!", "piece-1")).toBe("piece-1");
  });

  test("selects at most 3 non-marginalia features for artwork, prioritizing commissioned pieces", () => {
    expect(MAX_ARTICLE_PLATES).toBe(3);
    const pieces = [
      { id: "1", kind: "saved" },
      { id: "2", kind: "commissioned" },
      { id: "3", kind: "bookmark" },
      { id: "4", kind: "brief" },
      { id: "5", kind: "commissioned" },
      { id: "6", kind: "marginalia" },
    ];
    const selected = selectPiecesForArtwork(pieces);
    expect(selected.map((p) => p.id)).toEqual(["2", "5", "1"]);
  });
});

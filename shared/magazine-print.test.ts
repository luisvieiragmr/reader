import { describe, expect, test } from "vitest";
import {
  MAX_PRINT_ARTICLE_PLATES,
  planPrintArtwork,
  buildArticlePlatePrompt,
  selectPrintPiecesForArtwork,
} from "./magazine-art";
import { getMagazineArtStyle } from "./magazine-styles";
import { renderEditorialGraphicHtml } from "./magazine-graphic-svg";
import {
  buildFallbackPrintEnrichment,
  inferDefaultPrintRole,
  type EditorialGraphic,
} from "./magazine-graphics";
import {
  A5_BLEED_MM,
  A5_TRIM_MM,
  calculatePrintImposition,
  curatePrintPieces,
  extractPrintCitations,
  type PrintPieceInput,
} from "./magazine-print";

describe("print curation and graphics", () => {
  test("infers sensible default print roles for legacy pieces", () => {
    expect(
      inferDefaultPrintRole({ kind: "commissioned", wordCount: 900 }),
    ).toBe("feature");
    expect(inferDefaultPrintRole({ kind: "saved", wordCount: 1200 })).toBe(
      "feature",
    );
    expect(inferDefaultPrintRole({ kind: "bookmark", wordCount: 280 })).toBe(
      "dispatch",
    );
    expect(inferDefaultPrintRole({ kind: "brief", wordCount: 450 })).toBe(
      "digital_only",
    );
    expect(inferDefaultPrintRole({ kind: "marginalia", wordCount: 90 })).toBe(
      "marginalia",
    );
  });

  test("curatePrintPieces splits shared issue pieces cleanly and respects UI overrides", () => {
    const pieces: PrintPieceInput[] = [
      {
        _id: "p1",
        position: 0,
        slug: "opener",
        kind: "commissioned",
        title: "The Slow Machine",
        bodyHtml: "<p>Long commissioned essay.</p>",
        wordCount: 1400,
        artUrl: null,
        printRole: "feature",
      },
      {
        _id: "p2",
        position: 1,
        slug: "short-note",
        kind: "bookmark",
        title: "Quick X Thread",
        bodyHtml: "<p>Short thread.</p>",
        wordCount: 240,
        artUrl: null,
        printRole: "dispatch",
      },
      {
        _id: "p3",
        position: 2,
        slug: "release-recap",
        kind: "brief",
        title: "Weekly Model Releases",
        bodyHtml: "<p>Timely news update.</p>",
        wordCount: 420,
        artUrl: null,
        printRole: "digital_only",
      },
      {
        _id: "p4",
        position: 3,
        slug: "marginalia",
        kind: "marginalia",
        title: "Marginalia",
        bodyHtml: "",
        wordCount: 60,
        artUrl: null,
        highlights: [
          { quote: "Good tools age slowly.", articleTitle: "Craft Notes" },
        ],
      },
    ];

    const defaultCut = curatePrintPieces(pieces);
    expect(defaultCut.features.map((p) => p._id)).toEqual(["p1"]);
    expect(defaultCut.dispatches.map((p) => p._id)).toEqual(["p2"]);
    expect(defaultCut.digitalOnly.map((p) => p._id)).toEqual(["p3"]);
    expect(defaultCut.marginalia?._id).toBe("p4");

    // Promote dispatch p2 to feature and bring p3 into dispatches.
    const overridden = curatePrintPieces(pieces, {
      p2: "feature",
      p3: "dispatch",
    });
    expect(overridden.features.map((p) => p._id)).toEqual(["p1", "p2"]);
    expect(overridden.dispatches.map((p) => p._id)).toEqual(["p3"]);
    expect(overridden.digitalOnly).toEqual([]);
  });

  test("selectPrintPiecesForArtwork covers all print features up to MAX_PRINT_ARTICLE_PLATES", () => {
    expect(MAX_PRINT_ARTICLE_PLATES).toBe(6);
    const pieces = [
      { id: "1", kind: "saved", printRole: "dispatch" as const },
      { id: "2", kind: "saved", printRole: "feature" as const },
      { id: "3", kind: "commissioned", printRole: "feature" as const },
      { id: "4", kind: "find", printRole: "feature" as const },
      { id: "5", kind: "brief", printRole: "digital_only" as const },
      { id: "6", kind: "marginalia", printRole: "marginalia" as const },
    ];
    expect(selectPrintPiecesForArtwork(pieces).map((p) => p.id)).toEqual([
      "3",
      "2",
      "4",
    ]);
  });

  test("plans one wide print lead before checking for missing art", () => {
    const plan = planPrintArtwork([
      { kind: "commissioned", printRole: "digital_only" as const },
      {
        kind: "commissioned",
        printRole: "feature" as const,
        artStorageId: "old",
      },
      { kind: "saved", printRole: "feature" as const },
    ]);
    expect(plan.map(({ aspectRatio }) => aspectRatio)).toEqual(["3:2", "3:4"]);
    const prompt = buildArticlePlatePrompt({
      style: getMagazineArtStyle("bauhaus"),
      articleTitle: "A long view",
      visualBrief: "A winding ribbon",
      hasCoverReference: true,
      aspectRatio: plan[0].aspectRatio,
    });
    expect(prompt).toContain("3:2 landscape");
    expect(prompt).toContain("centre fold");
    expect(prompt).not.toContain("3:4 portrait");
  });

  test("counts notes for a three-page interior separately from the cover", () => {
    expect(
      calculatePrintImposition({
        binding: "saddle_stitch",
        rawInteriorPages: 3,
      }),
    ).toMatchObject({
      rawInteriorPages: 3,
      totalInteriorPages: 4,
      notesPagesAdded: 1,
      totalBookPages: 8,
    });
  });

  test("extractPrintCitations strips inline URLs into deduplicated superscript endnotes and folds trailing Sources", () => {
    const md = [
      "As reported in [Works in Progress](https://worksinprogress.co/story) and [Nature](https://nature.com/paper).",
      "",
      "Later [the same essay](https://worksinprogress.co/story) expands the point.",
      "",
      "## Sources",
      "- [Works in Progress](https://worksinprogress.co/story)",
      "- [Ars Technica](https://arstechnica.com/extra)",
    ].join("\n");

    const { bodyMarkdown, citations } = extractPrintCitations(md);
    expect(bodyMarkdown).toContain("Works in Progress[^1]");
    expect(bodyMarkdown).toContain("Nature[^2]");
    expect(bodyMarkdown).toContain("the same essay[^1]");
    expect(bodyMarkdown).not.toContain("https://");
    expect(bodyMarkdown).not.toContain("## Sources");
    expect(citations).toEqual([
      {
        index: 1,
        label: "Works in Progress",
        host: "worksinprogress.co",
        url: "https://worksinprogress.co/story",
      },
      {
        index: 2,
        label: "Nature",
        host: "nature.com",
        url: "https://nature.com/paper",
      },
      {
        index: 3,
        label: "Ars Technica",
        host: "arstechnica.com",
        url: "https://arstechnica.com/extra",
      },
    ]);
  });

  test("calculatePrintImposition pads to multiple of 4 and computes A5 EU bleed + spine geometry", () => {
    expect(A5_TRIM_MM).toEqual({ width: 148, height: 210 });
    expect(A5_BLEED_MM).toEqual({ width: 154, height: 216 });

    const saddle = calculatePrintImposition({
      rawInteriorPages: 33,
      binding: "saddle_stitch",
    });
    expect(saddle.notesPagesAdded).toBe(3);
    expect(saddle.totalInteriorPages).toBe(36);
    expect(saddle.totalInteriorPages % 4).toBe(0);
    expect(saddle.spineWidthMm).toBe(0);
    expect(saddle.coverWrapMm).toEqual({ width: 302, height: 216 });
    expect(saddle.warnings).toEqual([]);

    const perfect = calculatePrintImposition({
      rawInteriorPages: 62,
      binding: "perfect_bound",
    });
    expect(perfect.notesPagesAdded).toBe(2);
    expect(perfect.totalInteriorPages).toBe(64);
    expect(perfect.spineWidthMm).toBeGreaterThan(3.5);
    expect(perfect.coverWrapMm.width).toBeCloseTo(
      148 * 2 + perfect.spineWidthMm + 6,
      2,
    );
    expect(perfect.recommendedBinding).toBe("perfect_bound");

    // Saddle stitch over 48 pages emits Lulu cap warning.
    const tooThickSaddle = calculatePrintImposition({
      rawInteriorPages: 48,
      binding: "saddle_stitch",
    });
    expect(tooThickSaddle.warnings.length).toBe(1);
    expect(tooThickSaddle.recommendedBinding).toBe("perfect_bound");
  });

  test("renders vector HTML+SVG safely for all four editorial graphic kinds", () => {
    const graphics: EditorialGraphic[] = [
      {
        kind: "metrics",
        title: "Power Draw <2026>",
        items: [
          { value: "42%", label: "Grid share", context: "EU Q3" },
          { value: "3.2x", label: "Throughput" },
        ],
      },
      {
        kind: "timeline",
        title: "Press Evolution",
        events: [
          { marker: "1923", label: "Dessau", detail: "Geometric typography." },
          { marker: "1968", label: "Offset", detail: "Small-press boom." },
          { marker: "2026", label: "Digital", detail: "Run-of-one POD." },
        ],
      },
      {
        kind: "comparison",
        title: "Two Schools",
        leftLabel: "Local-First",
        rightLabel: "Cloud-Native",
        rows: [
          { dimension: "Latency", left: "Zero ms", right: "Network bound" },
          { dimension: "Sync", left: "CRDT merge", right: "Single leader" },
        ],
      },
      {
        kind: "framework",
        title: "Three Layers",
        nodes: [
          { label: "Capture", detail: "Save signals quietly." },
          { label: "Curate", detail: "Filter for timelessness." },
          { label: "Print", detail: "Typeset to finite spreads." },
        ],
      },
    ];

    for (const graphic of graphics) {
      const html = renderEditorialGraphicHtml(graphic);
      expect(html).toContain(`data-graphic-kind="${graphic.kind}"`);
      expect(html).toContain("<svg");
    }
    expect(renderEditorialGraphicHtml(graphics[0]!)).toContain("&lt;2026&gt;");
  });

  test("buildFallbackPrintEnrichment yields standfirsts, pull quotes, and closing questions", () => {
    const result = buildFallbackPrintEnrichment([
      {
        slug: "slow-tools",
        kind: "commissioned",
        title: "Slow Tools",
        bodyHtml:
          "First sentence introduces the core theme of slow craft in modern software engineering. Second sentence adds historical context from printmaking workshops in Europe. Third sentence argues that finite objects create calm focus when screens push endless scroll. Fourth sentence closes with practical examples from daily work.",
        wordCount: 480,
      },
    ]);
    expect(result.pieces[0]?.printRole).toBe("feature");
    expect(result.pieces[0]?.printDeck).toBeTruthy();
    expect(result.pieces[0]?.pullQuote).toBeTruthy();
    expect(result.openQuestions.length).toBeGreaterThanOrEqual(2);
  });
});

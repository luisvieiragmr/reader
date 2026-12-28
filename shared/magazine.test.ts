import { describe, expect, test } from "vitest";
import {
  buildArticlePlatePrompt,
  buildCoverPrompt,
  MAX_ARTICLE_PLATES,
  selectPiecesForArtwork,
} from "./magazine-art";
import {
  balanceCandidatesByOrigin,
  formatIssueDateLabel,
  isoWeekKey,
  normalizePlannedIssue,
  PLANNER_SYSTEM,
  slugifyPieceTitle,
  type MagazineCandidate,
  type PlannedMagazineIssue,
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

  test("PLANNER_SYSTEM treats theme as a loose umbrella, demands domain range, and forbids duplicate theses", () => {
    expect(PLANNER_SYSTEM).toContain("loose umbrella");
    expect(PLANNER_SYSTEM).toContain("genuine range across domains");
    expect(PLANNER_SYSTEM).toContain("Never select two pieces that make the same core argument");
    expect(PLANNER_SYSTEM).toContain("at most 1 existing brief");
    expect(PLANNER_SYSTEM).toContain("use DIFFERENT formats");
  });

  test("balanceCandidatesByOrigin prevents a noisy burst of finds from drowning out saved reading", () => {
    const items: Array<{ id: string; kind: MagazineCandidate["kind"] }> = [
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `find-${i}`,
        kind: "find" as const,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `saved-${i}`,
        kind: "saved" as const,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `bookmark-${i}`,
        kind: "bookmark" as const,
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `brief-${i}`,
        kind: "brief" as const,
      })),
    ];

    const balanced = balanceCandidatesByOrigin(items, (item) => item.kind, 16, {
      saved: 5,
      bookmark: 5,
      find: 4,
      brief: 2,
    });
    expect(balanced).toHaveLength(16);
    expect(balanced.filter((item) => item.kind === "saved").map((i) => i.id)).toEqual([
      "saved-0",
      "saved-1",
      "saved-2",
      "saved-3",
      "saved-4",
    ]);
    expect(balanced.filter((item) => item.kind === "bookmark")).toHaveLength(5);
    expect(balanced.filter((item) => item.kind === "find")).toHaveLength(4);
    expect(balanced.filter((item) => item.kind === "brief")).toHaveLength(2);

    // Backfills from available origins when other origins are empty.
    const onlyFinds = items.filter((item) => item.kind === "find");
    const backfilled = balanceCandidatesByOrigin(
      onlyFinds,
      (item) => item.kind,
      12,
    );
    expect(backfilled).toHaveLength(12);
    expect(backfilled[0]?.id).toBe("find-0");
  });

  test("normalizePlannedIssue caps briefs, enforces disjoint support, and forces distinct commissioned formats", () => {
    const candidates: MagazineCandidate[] = [
      { id: "saved-1", kind: "saved", title: "Saved 1", url: "https://a.test/1", createdAt: 1 },
      { id: "brief-1", kind: "brief", title: "Brief 1", url: "urn:reader:brief:1", createdAt: 2 },
      { id: "brief-2", kind: "brief", title: "Brief 2", url: "urn:reader:brief:2", createdAt: 3 },
      { id: "find-1", kind: "find", title: "Find 1", url: "https://b.test/1", createdAt: 4 },
      { id: "bookmark-1", kind: "bookmark", title: "Bookmark 1", url: "https://c.test/1", createdAt: 5 },
      { id: "bookmark-2", kind: "bookmark", title: "Bookmark 2", url: "https://c.test/2", createdAt: 6 },
    ];

    const rawPlan: PlannedMagazineIssue = {
      themeTitle: " Late Winter ",
      coverVisualBrief: "A balanced minimalist composition.",
      coverAlt: "Minimalist cover illustration.",
      printLetter: { title: "What remains? ", body: " A short letter. " },
      existingPieces: [
        { candidateId: "saved-1", visualBrief: "Brief A" },
        { candidateId: "brief-1", visualBrief: "Brief B" },
        { candidateId: "brief-2", visualBrief: "Brief C" },
        { candidateId: "find-1", visualBrief: "Brief D" },
      ],
      commissionedPieces: [
        {
          title: "Opening Essay",
          domain: "systems",
          subject: "Rust GPU kernels",
          angle: "How ordinary Rust beats hand-tuned CUDA in practice.",
          format: "deep_dive",
          visualBrief: "Scene 1",
          supportCandidateIds: ["saved-1", "bookmark-1"],
        },
        {
          title: "Closing Essay",
          domain: "games",
          subject: "Game feel and input latency",
          angle: "Why sub-frame responsiveness shapes player intuition.",
          format: "deep_dive",
          visualBrief: "Scene 2",
          supportCandidateIds: ["brief-1", "bookmark-1", "bookmark-2"],
        },
      ],
      includeMarginalia: false,
    };

    const normalized = normalizePlannedIssue(rawPlan, candidates);
    expect(normalized.printLetter).toEqual({ title: "What remains?", body: "A short letter." });

    // Brief cap drops the second brief when human-written candidates exist.
    expect(normalized.existingPieces.map((p) => p.candidateId)).toEqual([
      "saved-1",
      "brief-1",
      "find-1",
    ]);
    // Support IDs already selected in existingPieces or used by essay 0 are stripped.
    expect(normalized.commissionedPieces[0]?.supportCandidateIds).toEqual([
      "bookmark-1",
    ]);
    expect(normalized.commissionedPieces[1]?.supportCandidateIds).toEqual([
      "bookmark-2",
    ]);
    // Identical format on essay 1 flips to a contrasting format.
    expect(normalized.commissionedPieces[0]?.format).toBe("deep_dive");
    expect(normalized.commissionedPieces[1]?.format).toBe("field_note");
  });
});

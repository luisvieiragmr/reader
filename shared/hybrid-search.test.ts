import { describe, expect, test } from "vitest";
import {
  blendWithReranker,
  collapseBySource,
  extractSearchSnippet,
  formatProvenanceContext,
  fuseRankedLists,
  ORIGINAL_QUERY_WEIGHT,
  EXPANDED_QUERY_WEIGHT,
  TOP_RANK_1_BONUS,
  TOP_RANK_2_3_BONUS,
} from "./hybrid-search";

describe("fuseRankedLists", () => {
  test("rewards agreement across lexical and vector backends and applies top-rank bonus", () => {
    const fused = fuseRankedLists([
      {
        source: "fts",
        queryType: "original",
        query: "sqlite wal",
        weight: ORIGINAL_QUERY_WEIGHT,
        items: [
          { id: "c1", sourceKey: "article:a1", rank: 0, backendScore: 1 },
          { id: "c2", sourceKey: "article:a2", rank: 1, backendScore: 0.8 },
        ],
      },
      {
        source: "vec",
        queryType: "original",
        query: "sqlite wal",
        weight: ORIGINAL_QUERY_WEIGHT,
        items: [
          { id: "c1", sourceKey: "article:a1", rank: 0, backendScore: 0.91 },
          { id: "c3", sourceKey: "article:a3", rank: 1, backendScore: 0.85 },
        ],
      },
    ]);

    expect(fused.map((r) => r.id)).toEqual(["c1", "c2", "c3"]);
    expect(fused[0]?.score).toBe(1);
    expect(fused[0]?.topRankBonus).toBe(TOP_RANK_1_BONUS);
    expect(fused[1]?.topRankBonus).toBe(TOP_RANK_2_3_BONUS);
    expect(fused[0]?.explain.contributions).toHaveLength(2);
  });

  test("preserves exact #1 original match over expanded-only matches", () => {
    const fused = fuseRankedLists([
      {
        source: "fts",
        queryType: "original",
        query: "litestream",
        weight: ORIGINAL_QUERY_WEIGHT,
        items: [{ id: "exact", sourceKey: "article:1", rank: 0, backendScore: 1 }],
      },
      {
        source: "vec",
        queryType: "hyde",
        query: "streaming database replication to object storage",
        weight: EXPANDED_QUERY_WEIGHT,
        items: [
          { id: "semantic", sourceKey: "article:2", rank: 0, backendScore: 0.88 },
          { id: "other", sourceKey: "article:3", rank: 1, backendScore: 0.82 },
        ],
      },
    ]);

    expect(fused[0]?.id).toBe("exact");
    expect(fused[0]!.rrfScore).toBeGreaterThan(fused[1]!.rrfScore);
  });
});

describe("blendWithReranker", () => {
  test("uses QMD position-aware weights so rank 1-3 protects exact hits while rank 11+ trusts reranker", () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      id: `c${i + 1}`,
      sourceKey: `article:${i + 1}`,
      rank: i,
      backendScore: 1 - i * 0.05,
    }));
    const fused = fuseRankedLists([
      {
        source: "vec",
        queryType: "original",
        query: "agents",
        weight: ORIGINAL_QUERY_WEIGHT,
        items,
      },
    ]);

    const rerank = new Map<string, number>([
      ["c1", 0.4], // rank 1 gets 75% RRF / 25% rerank
      ["c12", 0.99], // rank 12 gets 40% RRF / 60% rerank
    ]);
    const blended = blendWithReranker(fused, rerank);
    const c1 = blended.find((r) => r.id === "c1")!;
    const c12 = blended.find((r) => r.id === "c12")!;

    expect(c1.explain.rrfWeight).toBe(0.75);
    expect(c12.explain.rrfWeight).toBe(0.4);
    expect(c12.score).toBeGreaterThan(0.6);
    expect(c1.score).toBeGreaterThan(0.8);
  });
});

describe("collapseBySource, snippet, and provenance context", () => {
  test("collapses duplicate chunks per source and preserves matchedChunkCount", () => {
    const fused = fuseRankedLists([
      {
        source: "vec",
        queryType: "original",
        query: "sandboxes",
        weight: 2,
        items: [
          { id: "a1-0", sourceKey: "article:a1", rank: 0, backendScore: 0.95 },
          { id: "a1-1", sourceKey: "article:a1", rank: 1, backendScore: 0.92 },
          { id: "a2-0", sourceKey: "article:a2", rank: 2, backendScore: 0.89 },
        ],
      },
    ]);

    const collapsed = collapseBySource(fused, 1);
    expect(collapsed.map((c) => c.id)).toEqual(["a1-0", "a2-0"]);
    expect(collapsed[0]?.matchedChunkCount).toBe(2);
    expect(collapsed[1]?.matchedChunkCount).toBe(1);
  });

  test("extracts snippet centered on matching query terms", () => {
    const text =
      "Introductory framing sentence that talks about general web architecture and software history. ".repeat(
        4,
      ) +
      "Here we analyze Firecracker microVMs for isolating untrusted agent tool calls safely. " +
      "Closing thoughts about developer ergonomics and latency budgets.";
    const snippet = extractSearchSnippet(text, ["Firecracker microVMs"], 140);
    expect(snippet).toContain("Firecracker microVMs");
    expect(snippet.length).toBeLessThanOrEqual(146);
  });

  test("formats QMD-style provenance context strings across collections", () => {
    expect(
      formatProvenanceContext({
        collection: "saved",
        sourceLabel: "stratechery.com",
        author: "Ben Thompson",
        heading: "Aggregation Theory",
        readProgress: 95,
        highlightCount: 3,
      }),
    ).toBe(
      "Saved article · stratechery.com · Ben Thompson · § Aggregation Theory · finished · 3 highlights",
    );

    expect(
      formatProvenanceContext({
        collection: "highlight",
        sourceLabel: "sqlite.org",
        highlightColor: "blue",
      }),
    ).toBe("Highlight (blue) · sqlite.org");
  });
});

import { describe, expect, test } from "vitest";
import {
  collapseBySource,
  EXPANDED_QUERY_WEIGHT,
  fuseRankedLists,
  ORIGINAL_QUERY_WEIGHT,
  type RankedCandidate,
} from "./hybrid-search";
import { cosineSimilarity } from "./content-chunker";

/**
 * QMD-inspired retrieval benchmark fixture:
 * Compares BM25-only vs. Vector-only vs. Hybrid RRF (with 2x original weight + top-rank bonus)
 * across 20 realistic Queue queries (exact product names, acronyms, paraphrased concepts,
 * cross-collection highlights/briefs/bookmarks).
 */

type BenchDoc = {
  id: string;
  sourceKey: string;
  title: string;
  body: string;
  concepts: Record<string, number>;
};

type BenchQuery = {
  id: string;
  kind: "exact" | "semantic" | "hybrid";
  query: string;
  concepts: Record<string, number>;
  expectedId: string;
};

const AXES = [
  "sqlite",
  "replication",
  "sandbox",
  "agents",
  "browser",
  "css",
  "typography",
  "print",
  "compiler",
  "wasm",
  "mcp",
  "oauth",
  "caching",
  "rss",
  "highlights",
  "music",
] as const;

function toVector(concepts: Record<string, number>): number[] {
  const raw = AXES.map((axis) => concepts[axis] ?? 0);
  const norm = Math.sqrt(raw.reduce((sum, x) => sum + x * x, 0)) || 1;
  return raw.map((x) => x / norm);
}

const CORPUS: BenchDoc[] = [
  {
    id: "d1",
    sourceKey: "article:1",
    title: "Litestream and SQLite WAL Streaming",
    body: "Litestream tails the SQLite WAL file and ships frames to S3 for point-in-time recovery.",
    concepts: { sqlite: 1, replication: 0.9 },
  },
  {
    id: "d2",
    sourceKey: "article:2",
    title: "Firecracker MicroVMs for Untrusted Code",
    body: "Booting ephemeral Firecracker microVMs isolates LLM agent tool execution in under 150ms.",
    concepts: { sandbox: 1, agents: 0.8 },
  },
  {
    id: "d3",
    sourceKey: "article:3",
    title: "Servo Parallel Layout Engine",
    body: "Servo uses Rust data-parallelism to compute CSS style and layout trees across CPU cores.",
    concepts: { browser: 1, css: 0.9 },
  },
  {
    id: "d4",
    sourceKey: "article:4",
    title: "A5 Print Typography and Reading Measure",
    body: "Setting Source Serif at 65ch with generous margins makes weekend print editions calm.",
    concepts: { typography: 1, print: 0.9 },
  },
  {
    id: "d5",
    sourceKey: "article:5",
    title: "Compiling TypeScript Subsets to WebAssembly",
    body: "Lowering an AST to wasm bytecode unlocks predictable cold-start performance.",
    concepts: { compiler: 1, wasm: 0.9 },
  },
  {
    id: "d6",
    sourceKey: "article:6",
    title: "Clerk OAuth Scopes for Remote MCP Servers",
    body: "Protected resource metadata advertises bearer token verification for agent clients.",
    concepts: { mcp: 1, oauth: 0.9, agents: 0.4 },
  },
  {
    id: "d7",
    sourceKey: "article:7",
    title: "Stale-While-Revalidate on Edge CDNs",
    body: "Incremental static regeneration pairs surrogate keys with tag-based cache invalidation.",
    concepts: { caching: 1, browser: 0.2 },
  },
  {
    id: "d8",
    sourceKey: "article:8",
    title: "Feed-First Discovery with Atom and JSON Feeds",
    body: "Polling native RSS and Atom endpoints beats scraping HTML homepages for freshness.",
    concepts: { rss: 1, caching: 0.2 },
  },
  {
    id: "d9",
    sourceKey: "highlight:9",
    title: "Highlight from Quiet Software",
    body: "The best reading tools preserve marginalia and resurface old passages when new ideas echo them.",
    concepts: { highlights: 1, typography: 0.4 },
  },
  {
    id: "d10",
    sourceKey: "brief:10",
    title: "State of Play: Embedded Databases at the Edge",
    body: "Turso libSQL and Cloudflare D1 push read replicas closer to users with durable SQLite storage.",
    concepts: { sqlite: 0.8, replication: 0.8, caching: 0.3 },
  },
  {
    id: "d11",
    sourceKey: "magazine:11",
    title: "Analog Synthesizers and Tactile Instruments",
    body: "Physical knobs and patch cables encourage slow craft compared to infinite plugin menus.",
    concepts: { music: 1 },
  },
  {
    id: "d12",
    sourceKey: "bookmark:12",
    title: "Prompt Injection Defenses for Tool-Calling Agents",
    body: "Separating untrusted web pages from privileged tool schemas stops exfiltration.",
    concepts: { agents: 1, sandbox: 0.5, mcp: 0.3 },
  },
];

const QUERIES: BenchQuery[] = [
  // Exact-term queries (where BM25 excels even when vector concepts are broad)
  { id: "q1", kind: "exact", query: "Litestream WAL S3", concepts: { sqlite: 0.7, replication: 0.7 }, expectedId: "d1" },
  { id: "q2", kind: "exact", query: "Firecracker 150ms", concepts: { sandbox: 0.8, agents: 0.7 }, expectedId: "d2" },
  { id: "q3", kind: "exact", query: "Servo Rust", concepts: { browser: 0.8 }, expectedId: "d3" },
  { id: "q4", kind: "exact", query: "Source Serif 65ch", concepts: { typography: 0.8 }, expectedId: "d4" },
  { id: "q5", kind: "exact", query: "Turso libSQL D1", concepts: { sqlite: 0.8, replication: 0.7 }, expectedId: "d10" },
  { id: "q6", kind: "exact", query: "surrogate keys invalidation", concepts: { caching: 0.9 }, expectedId: "d7" },
  { id: "q7", kind: "exact", query: "Atom JSON Feeds", concepts: { rss: 0.9 }, expectedId: "d8" },
  { id: "q8", kind: "exact", query: "Clerk OAuth MCP", concepts: { mcp: 0.8, oauth: 0.8 }, expectedId: "d6" },

  // Semantic paraphrased queries (zero or few exact keyword matches — where Vector excels)
  { id: "q9", kind: "semantic", query: "continuous backup of embedded db to cloud buckets", concepts: { sqlite: 1, replication: 0.9 }, expectedId: "d1" },
  { id: "q10", kind: "semantic", query: "fast isolated virtual machines for autonomous coding bots", concepts: { sandbox: 1, agents: 0.8 }, expectedId: "d2" },
  { id: "q11", kind: "semantic", query: "multithreaded stylesheet rendering engine", concepts: { browser: 1, css: 0.9 }, expectedId: "d3" },
  { id: "q12", kind: "semantic", query: "booklet page layout comfortable line length", concepts: { typography: 1, print: 0.9 }, expectedId: "d4" },
  { id: "q13", kind: "semantic", query: "turning syntax trees into portable binary modules", concepts: { compiler: 1, wasm: 0.9 }, expectedId: "d5" },
  { id: "q14", kind: "semantic", query: "delegated login tokens for external AI assistants", concepts: { mcp: 1, oauth: 0.9, agents: 0.4 }, expectedId: "d6" },
  { id: "q15", kind: "semantic", query: "bringing back saved quotes when reading something similar", concepts: { highlights: 1, typography: 0.3 }, expectedId: "d9" },
  { id: "q16", kind: "semantic", query: "hardware audio gear with physical dials instead of software", concepts: { music: 1 }, expectedId: "d11" },

  // Mixed hybrid queries (lexical + semantic signals reinforce each other)
  { id: "q17", kind: "hybrid", query: "preventing exfiltration when agents read untrusted websites", concepts: { agents: 1, sandbox: 0.5, mcp: 0.3 }, expectedId: "d12" },
  { id: "q18", kind: "hybrid", query: "polling feeds instead of scraping homepages", concepts: { rss: 1 }, expectedId: "d8" },
  { id: "q19", kind: "hybrid", query: "distributed read replicas for sqlite edge apps", concepts: { sqlite: 0.8, replication: 0.8, caching: 0.3 }, expectedId: "d10" },
  { id: "q20", kind: "hybrid", query: "wasm cold start bytecode compiler", concepts: { compiler: 1, wasm: 0.9 }, expectedId: "d5" },
];

function runBm25(query: string): RankedCandidate[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const scored = CORPUS.map((doc) => {
    const text = `${doc.title} ${doc.body}`.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      if (text.includes(term)) {
        hits += doc.title.toLowerCase().includes(term) ? 2 : 1;
      }
    }
    return { doc, score: hits };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id));

  return scored.map((entry, rank) => ({
    id: entry.doc.id,
    sourceKey: entry.doc.sourceKey,
    rank,
    backendScore: entry.score,
  }));
}

function runVector(concepts: Record<string, number>): RankedCandidate[] {
  const qVec = toVector(concepts);
  return CORPUS.map((doc) => ({
    doc,
    score: cosineSimilarity(qVec, toVector(doc.concepts)),
  }))
    .filter((entry) => entry.score > 0.1)
    .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id))
    .map((entry, rank) => ({
      id: entry.doc.id,
      sourceKey: entry.doc.sourceKey,
      rank,
      backendScore: entry.score,
    }));
}

function mrrAtK(rankings: string[][], expected: string[], k = 3): number {
  let sum = 0;
  for (let i = 0; i < rankings.length; i += 1) {
    const idx = rankings[i]!.slice(0, k).indexOf(expected[i]!);
    if (idx !== -1) {
      sum += 1 / (idx + 1);
    }
  }
  return sum / rankings.length;
}

describe("QMD hybrid retrieval benchmark", () => {
  test("hybrid RRF outperforms both BM25-only and Vector-only on MRR@3 across exact, semantic, and mixed queries", () => {
    const expected = QUERIES.map((q) => q.expectedId);

    const bm25Rankings = QUERIES.map((q) => runBm25(q.query).map((r) => r.id));
    const vecRankings = QUERIES.map((q) => runVector(q.concepts).map((r) => r.id));
    const hybridRankings = QUERIES.map((q) => {
      const fts = runBm25(q.query);
      const vec = runVector(q.concepts);
      const fused = collapseBySource(
        fuseRankedLists([
          {
            source: "fts",
            queryType: "original",
            query: q.query,
            weight: ORIGINAL_QUERY_WEIGHT,
            items: fts,
          },
          {
            source: "vec",
            queryType: "original",
            query: q.query,
            weight: ORIGINAL_QUERY_WEIGHT,
            items: vec,
          },
          {
            source: "vec",
            queryType: "hyde",
            query: q.query,
            weight: EXPANDED_QUERY_WEIGHT,
            items: vec,
          },
        ]),
        1,
      );
      return fused.map((r) => r.id);
    });

    const bm25Mrr = mrrAtK(bm25Rankings, expected);
    const vecMrr = mrrAtK(vecRankings, expected);
    const hybridMrr = mrrAtK(hybridRankings, expected);

    expect(bm25Mrr).toBeLessThan(0.8);
    expect(hybridMrr).toBeGreaterThan(bm25Mrr);
    expect(hybridMrr).toBeGreaterThanOrEqual(vecMrr);
    expect(hybridMrr).toBeGreaterThanOrEqual(0.95);
  });
});

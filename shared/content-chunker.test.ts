import { describe, expect, test } from "vitest";
import {
  chunkMarkdownDocument,
  computeContentHash,
  cosineSimilarity,
  extractAnchorText,
  formatChunkForEmbedding,
  formatChunkForLexicalIndex,
  meanPoolNormalize,
  normalizeBodyForChunking,
} from "./content-chunker";

describe("normalizeBodyForChunking", () => {
  test("converts legacy HTML into clean markdown preserving headings and code", () => {
    const html = `
      <article>
        <h2>Storage Architecture</h2>
        <p>Write-ahead logging keeps <strong>durable</strong> commits fast.</p>
        <pre><code>PRAGMA journal_mode = WAL;</code></pre>
        <blockquote><p>Always benchmark with realistic page sizes.</p></blockquote>
      </article>
    `;
    const normalized = normalizeBodyForChunking(html);
    expect(normalized).toContain("## Storage Architecture");
    expect(normalized).toContain("Write-ahead logging keeps durable commits fast.");
    expect(normalized).toContain("```\nPRAGMA journal_mode = WAL;\n```");
    expect(normalized).toContain("> Always benchmark with realistic page sizes.");
  });

  test("strips verbose markdown image URLs and unwraps link URLs while keeping text", () => {
    const md =
      "Check ![diagram](https://cdn.example.com/huge/image.png?w=1600) and read [SQLite docs](https://sqlite.org/wal.html).";
    const normalized = normalizeBodyForChunking(md);
    expect(normalized).toContain("diagram");
    expect(normalized).not.toContain("https://cdn.example.com");
    expect(normalized).toContain("SQLite docs");
    expect(normalized).not.toContain("https://sqlite.org");
  });
});

describe("chunkMarkdownDocument", () => {
  test("prefers section headings over closer newlines and tracks active headings", () => {
    const intro = "Alpha paragraph explaining foundational concepts. ".repeat(18);
    const sectionTwo = "Beta section covering distributed consensus protocols. ".repeat(20);
    const doc = `# Overview\n\n${intro}\n\n## Consensus Protocols\n\n${sectionTwo}`;

    const chunks = chunkMarkdownDocument(doc, {
      targetChars: 950,
      maxChars: 1200,
      breakWindowChars: 350,
      overlapChars: 150,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0]?.heading).toBe("Overview");
    expect(chunks[1]?.heading).toBe("Consensus Protocols");
    expect(chunks[1]?.text.startsWith("## Consensus Protocols")).toBe(true);
    expect(chunks[0]?.seq).toBe(0);
    expect(chunks[1]?.seq).toBe(1);
  });

  test("keeps fenced code blocks intact when approaching a chunk boundary", () => {
    const lead = "Setup prose before the snippet. ".repeat(18);
    const code = [
      "```ts",
      "export function verify(token: string) {",
      "  const parts = token.split('.');",
      "  return parts.length === 3;",
      "}",
      "```",
    ].join("\n");
    const tail = "Follow-up commentary after the code block. ".repeat(18);
    const doc = `${lead}\n\n${code}\n\n${tail}`;

    const chunks = chunkMarkdownDocument(doc, {
      targetChars: 650,
      maxChars: 950,
      breakWindowChars: 300,
      overlapChars: 100,
    });

    const chunkWithCode = chunks.find((c) => c.text.includes("export function verify"));
    expect(chunkWithCode).toBeDefined();
    expect(chunkWithCode?.text).toContain("return parts.length === 3;");
    expect(chunkWithCode?.text).toContain("```ts");
  });

  test("applies prose overlap across non-heading cuts and respects maxChunks cap", () => {
    const paragraphs = Array.from(
      { length: 25 },
      (_, i) => `Paragraph ${i + 1}: ` + "Systems software engineering detail. ".repeat(12),
    ).join("\n\n");

    const chunks = chunkMarkdownDocument(paragraphs, {
      targetChars: 700,
      maxChars: 900,
      breakWindowChars: 250,
      overlapChars: 140,
      maxChunks: 5,
    });

    expect(chunks).toHaveLength(5);
    expect(chunks[1]!.startOffset).toBeLessThan(chunks[0]!.endOffset);
    expect(chunks[0]!.anchorText.length).toBeGreaterThan(20);
  });

  test("extracts clean anchor text skipping headings and list bullets", () => {
    const anchor = extractAnchorText(
      "## Architecture\n\n- **Hybrid search** blends lexical BM25 with semantic cosine retrieval.",
    );
    expect(anchor).toBe(
      "Hybrid search blends lexical BM25 with semantic cosine retrieval.",
    );
  });
});

describe("hashing, formatting, and vector math", () => {
  test("produces stable content hashes and detects changes", async () => {
    const a = await computeContentHash({
      collection: "saved",
      title: "SQLite WAL",
      body: "Body text",
    });
    const b = await computeContentHash({
      collection: "saved",
      title: "SQLite WAL",
      body: "Body text",
    });
    const c = await computeContentHash({
      collection: "saved",
      title: "SQLite WAL",
      body: "Updated body text",
    });

    expect(a).toBe(b);
    expect(a).toHaveLength(64);
    expect(c).not.toBe(a);
  });

  test("formats embedding and lexical payloads with title and heading context", () => {
    expect(
      formatChunkForEmbedding({
        title: "SQLite WAL",
        heading: "Checkpointing",
        sourceLabel: "sqlite.org",
        text: "Frames accumulate in the WAL file.",
      }),
    ).toBe("SQLite WAL — Checkpointing (sqlite.org)\n\nFrames accumulate in the WAL file.");

    expect(
      formatChunkForLexicalIndex({
        title: "SQLite WAL",
        heading: "Checkpointing",
        author: "D. Richard Hipp",
        sourceLabel: "sqlite.org",
        text: "Frames accumulate in the WAL file.",
      }),
    ).toContain("D. Richard Hipp");
  });

  test("mean-pools chunk vectors into an L2-normalized document vector", () => {
    const pooled = meanPoolNormalize([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    expect(pooled).toHaveLength(3);
    expect(pooled[0]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(pooled[1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(pooled[2]).toBeCloseTo(0, 5);
    expect(cosineSimilarity(pooled, [1, 1, 0])).toBeCloseTo(1, 5);
  });
});

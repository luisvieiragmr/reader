import { expect, test } from "vitest";
import {
  articleFromResearch,
  formatBriefParagraphs,
  normalizeCitationUrl,
} from "./research-article";

const citations = [
  { url: "https://nodejs.org/en/blog/a", title: "Node.js 27 alpha" },
  { url: "https://nodejs.org/en/blog/a", title: "Duplicate" },
  { url: "https://example.com/b" },
  { url: "javascript:alert(1)", title: "Unsafe" },
];

test("builds a sourced markdown article from sections", () => {
  const article = articleFromResearch({
    content: {
      title: "## Agents Reach the Runtime",
      sections: [
        {
          heading: "What shipped",
          text: "Node.js 27 ships [V8 15.6](https://nodejs.org/en/blog/a).",
        },
        { heading: "Empty", text: "  " },
        {
          heading: "Why it matters",
          text: "More *memory* by default ((https://www.example.com/b)).",
        },
      ],
    },
    citations,
  });
  expect(article).toEqual({
    title: "Agents Reach the Runtime",
    body: [
      "## What shipped",
      "",
      "Node.js 27 ships [V8 15.6](https://nodejs.org/en/blog/a).",
      "",
      "## Why it matters",
      "",
      "More *memory* by default ([example.com](https://www.example.com/b)).",
      "",
      "## Sources",
      "",
      "- [Node.js 27 alpha](https://nodejs.org/en/blog/a)",
      "- [https://example.com/b](https://example.com/b)",
    ].join("\n"),
    excerpt: "Node.js 27 ships V8 15.6.",
    wordCount: 15,
  });
});

test("links a single bare citation but leaves markdown links alone", () => {
  const article = articleFromResearch({
    content: {
      title: "Title",
      sections: [
        {
          heading: "One",
          text: "Claim (https://example.com/b) and [kept](https://nodejs.org/en/blog/a).",
        },
      ],
    },
    citations,
  });
  expect(article?.body.split("\n")[2]).toBe(
    "Claim ([example.com](https://example.com/b)) and [kept](https://nodejs.org/en/blog/a).",
  );
});

test("preserves trailing punctuation outside bare URL citations", () => {
  const article = articleFromResearch({
    content: {
      title: "Title",
      sections: [
        {
          heading: "Evidence",
          text: "First (https://example.com/b.) and second ((https://nodejs.org/en/blog/a;)).",
        },
      ],
    },
    citations,
  });
  expect(article?.body.split("\n")[2]).toBe(
    "First ([example.com](https://example.com/b).) and second ([nodejs.org](https://nodejs.org/en/blog/a);).",
  );
});

test("deduplicates citations across fragments and host case, adopting missing titles", () => {
  const article = articleFromResearch({
    content: {
      title: "Title",
      sections: [{ heading: "One", text: "Body text." }],
    },
    citations: [
      { url: "  https://Example.COM/article#intro  " },
      { url: "https://example.com/article#details", title: "Primary Report" },
      {
        url: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
        title: "[Rust (lang)]",
      },
      { url: "https://example.com/empty-title", title: "[]" },
    ],
  });
  expect(article?.body).toBe(
    [
      "## One",
      "",
      "Body text.",
      "",
      "## Sources",
      "",
      "- [Primary Report](https://Example.COM/article#intro)",
      "- [Rust (lang)](https://en.wikipedia.org/wiki/Rust_%28programming_language%29)",
      "- [https://example.com/empty-title](https://example.com/empty-title)",
    ].join("\n"),
  );
});

test("strips duplicated leading heading inside section text and normalizes CRLF", () => {
  const article = articleFromResearch({
    content: {
      title: "Title",
      sections: [
        {
          heading: "What changed",
          text: "## What changed\r\n\r\nFirst paragraph.\r\n\r\nSecond paragraph.",
        },
      ],
    },
    citations,
  });
  expect(article?.body.startsWith("## What changed\n\nFirst paragraph.\n\nSecond paragraph.")).toBe(
    true,
  );
});

test("normalizeCitationUrl accepts valid http(s) URLs and rejects unsafe or malformed inputs", () => {
  expect(normalizeCitationUrl(" https://example.com/a?x=1 ")).toBe(
    "https://example.com/a?x=1",
  );
  expect(normalizeCitationUrl("http://example.org/path")).toBe(
    "http://example.org/path",
  );
  expect(normalizeCitationUrl("javascript:alert(1)")).toBeNull();
  expect(normalizeCitationUrl("urn:reader:brief:2026-01-01")).toBeNull();
  expect(normalizeCitationUrl("https://example.com/bad url")).toBeNull();
  expect(normalizeCitationUrl("not a url")).toBeNull();
});

test("reads JSON text and refuses an article without sources or sections", () => {
  const content = JSON.stringify({
    title: "Title",
    sections: [{ heading: "One", text: "Body text." }],
  });
  expect(articleFromResearch({ content, citations })?.title).toBe("Title");
  expect(articleFromResearch({ content, citations: [citations[3]] })).toBeNull();
  expect(
    articleFromResearch({ content: { title: "Title", sections: [] }, citations }),
  ).toBeNull();
  expect(articleFromResearch({ content: "not json", citations })).toBeNull();
});

test("builds a multi-paragraph article from structured section paragraphs", () => {
  const article = articleFromResearch({
    content: {
      title: "Structured Brief",
      sections: [
        {
          heading: "Why latencies spike",
          paragraphs: [
            "## Why latencies spike\n\nFirst paragraph explains the queue bottleneck [ACM](https://nodejs.org/en/blog/a).",
            "   ",
            "However, batching changes the failure mode ((https://www.example.com/b)).",
          ],
        },
      ],
    },
    citations,
  });

  expect(article?.body).toBe(
    [
      "## Why latencies spike",
      "",
      "First paragraph explains the queue bottleneck [ACM](https://nodejs.org/en/blog/a).",
      "",
      "However, batching changes the failure mode ([example.com](https://www.example.com/b)).",
      "",
      "## Sources",
      "",
      "- [Node.js 27 alpha](https://nodejs.org/en/blog/a)",
      "- [https://example.com/b](https://example.com/b)",
    ].join("\n"),
  );
});

test("splits a dense chapter into logical paragraphs at discourse transitions without breaking citations or abbreviations", () => {
  const denseChapter = [
    "## Runtime economics",
    "",
    [
      "Production teams running autonomous agents report that retry storms account for nearly 40 percent of wasted token spend across U.S. deployments ([ACM](https://dl.acm.org/doi/10.1145/123)).",
      "In Node.js v22.1 and similar runtimes, naive exponential backoff keeps long context windows pinned in memory for minutes at a time while waiting on flaky upstream tools.",
      "However, structured circuit breakers introduced in recent SDK releases cut tail latency by 62 percent across multi-step benchmarks ([Cloudflare](https://blog.cloudflare.com/agents)).",
      "They also reduce duplicate writes when an external API times out after committing a mutation, which Dr. Elena Vance noted in her Q3 postmortem.",
      "Critics argue that aggressive failover masks silent schema drift, especially when fallback models return plausible but subtly truncated payloads ([MIT](https://mit.edu/report)).",
      "Meanwhile, [OpenAI](https://openai.com/blog) engineers and independent harness authors are converging on idempotency keys paired with deterministic tool replay.",
      "Looking ahead, the central unresolved question is whether orchestration frameworks should enforce strict per-step budgets by default or delegate policy to application teams.",
    ].join(" "),
    "",
    "## Sources",
    "",
    "- [ACM Study](https://dl.acm.org/doi/10.1145/123)",
    "- [Cloudflare](https://blog.cloudflare.com/agents)",
  ].join("\n");

  const formatted = formatBriefParagraphs(denseChapter);
  const [heading, ...rest] = formatted.split("\n\n");
  const sourcesIndex = rest.indexOf("## Sources");
  const paragraphs = rest.slice(0, sourcesIndex);

  expect(heading).toBe("## Runtime economics");
  expect(paragraphs.length).toBeGreaterThanOrEqual(3);
  expect(paragraphs.length).toBeLessThanOrEqual(4);
  // Every paragraph should be comfortably bounded rather than one wall of text.
  for (const para of paragraphs) {
    expect(para.split(/\s+/).length).toBeLessThan(110);
  }
  // Logical transitions should start new paragraphs, while pronoun continuations stay attached.
  expect(paragraphs.some((p) => p.startsWith("However, structured circuit breakers"))).toBe(
    true,
  );
  expect(paragraphs.some((p) => p.startsWith("Critics argue that aggressive failover"))).toBe(
    true,
  );
  expect(paragraphs.some((p) => p.startsWith("They also reduce"))).toBe(false);
  // Citations, abbreviations, versions, and sentence-opening links stay intact.
  expect(paragraphs[0]).toContain("U.S. deployments ([ACM](https://dl.acm.org/doi/10.1145/123)).");
  expect(paragraphs[0]).toContain("Node.js v22.1");
  expect(formatted).toContain("Dr. Elena Vance");
  expect(formatted).toContain("Meanwhile, [OpenAI](https://openai.com/blog) engineers");
  // Sources section is preserved verbatim.
  expect(rest.slice(sourcesIndex).join("\n\n")).toBe(
    "## Sources\n\n- [ACM Study](https://dl.acm.org/doi/10.1145/123)\n- [Cloudflare](https://blog.cloudflare.com/agents)",
  );
  // Formatting is idempotent.
  expect(formatBriefParagraphs(formatted)).toBe(formatted);
});

test("keeps trailing parenthetical citations attached to the sentence they cite and preserves sentence-opening links", () => {
  const dense = [
    "First sentence establishes the baseline throughput across three production regions with detailed instrumentation. ([Benchmark](https://example.com/bench))",
    "Second sentence explains how memory pressure compounds under concurrent streaming reads in multi-tenant clusters.",
    "However, a newer scheduler design eliminates head-of-line blocking under burst traffic. ([Paper](https://example.com/paper))",
    "[Anthropic](https://anthropic.com) researchers replicated the same scheduling improvement across isolated worker pools last quarter.",
    "Critics point out that the scheduler still assumes uniform job durations, which breaks down whenever long analytical queries share queues with interactive requests.",
    "Looking ahead, hybrid priority queues with dynamic preemption appear to offer the cleanest compromise between fairness and throughput.",
  ].join(" ");

  const formatted = formatBriefParagraphs(dense);
  const paragraphs = formatted.split("\n\n");

  expect(paragraphs.length).toBeGreaterThanOrEqual(2);
  for (const para of paragraphs) {
    // No paragraph should start with a stranded citation.
    expect(para.startsWith("([")).toBe(false);
  }
  expect(formatted).toContain(
    "([Benchmark](https://example.com/bench)) Second sentence",
  );
  expect(formatted).toContain(
    "([Paper](https://example.com/paper)) [Anthropic](https://anthropic.com) researchers",
  );
});

test("promotes single-newline sentence breaks into paragraphs while preserving lists, quotes, and code fences", () => {
  const markdown = [
    "## Overview",
    "First paragraph ends cleanly here.",
    "Second paragraph starts on the next line.",
    "",
    "> A quoted remark stays intact.",
    "> Even across two lines.",
    "",
    "- Bullet one stays a list.",
    "- Bullet two stays a list.",
    "",
    "```ts",
    "const x = 1.0;",
    "const y = 2.0;",
    "```",
  ].join("\n");

  const formatted = formatBriefParagraphs(markdown);
  expect(formatted).toBe(
    [
      "## Overview",
      "",
      "First paragraph ends cleanly here.",
      "",
      "Second paragraph starts on the next line.",
      "",
      "> A quoted remark stays intact.\n> Even across two lines.",
      "",
      "- Bullet one stays a list.\n- Bullet two stays a list.",
      "",
      "```ts\nconst x = 1.0;\nconst y = 2.0;\n```",
    ].join("\n"),
  );
});

test("leaves already well-paced paragraphs unchanged", () => {
  const brief = [
    "## Chapter One",
    "",
    "Short opening paragraph with two clear sentences. It sets up the main question without crowding the page.",
    "",
    "Second paragraph introduces concrete evidence from [Report](https://example.com/r). It stays concise and easy to scan.",
  ].join("\n");

  expect(formatBriefParagraphs(brief)).toBe(brief);
});

test("supports an unheaded opening lede and optional section headings", () => {
  const article = articleFromResearch({
    content: {
      title: "Why Checkpoints Stall Under Burst Writes",
      lede: "Every busy SQLite deployment hits the same quiet cliff once write bursts outpace WAL truncation [SQLite](https://nodejs.org/en/blog/a).",
      sections: [
        {
          paragraphs: [
            "An unheaded transitional paragraph continues naturally before the first explicit break.",
          ],
        },
        {
          heading: "The frame-ring bottleneck",
          paragraphs: [
            "Readers pin old frames while writers keep appending ((https://www.example.com/b)).",
          ],
        },
      ],
    },
    citations,
  });

  expect(article).not.toBeNull();
  expect(article?.excerpt).toBe(
    "Every busy SQLite deployment hits the same quiet cliff once write bursts outpace WAL truncation SQLite.",
  );
  expect(article?.body).toBe(
    [
      "Every busy SQLite deployment hits the same quiet cliff once write bursts outpace WAL truncation [SQLite](https://nodejs.org/en/blog/a).",
      "",
      "An unheaded transitional paragraph continues naturally before the first explicit break.",
      "",
      "## The frame-ring bottleneck",
      "",
      "Readers pin old frames while writers keep appending ([example.com](https://www.example.com/b)).",
      "",
      "## Sources",
      "",
      "- [Node.js 27 alpha](https://nodejs.org/en/blog/a)",
      "- [https://example.com/b](https://example.com/b)",
    ].join("\n"),
  );
  expect(article?.wordCount).toBeGreaterThan(25);
});

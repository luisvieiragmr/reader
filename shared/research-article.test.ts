import { expect, test } from "vitest";
import { articleFromResearch, normalizeCitationUrl } from "./research-article";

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

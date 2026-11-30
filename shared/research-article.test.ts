import { expect, test } from "vitest";
import { articleFromResearch } from "./research-article";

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

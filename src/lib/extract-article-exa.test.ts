import { describe, expect, test } from "vitest";
import {
  formatExaContentsItem,
  mapExaContentsResponse,
} from "./extract-article-exa";

describe("Exa contents fallback formatting", () => {
  test("extracts article metadata, strips duplicate title header, and counts words", () => {
    const article = formatExaContentsItem(
      {
        url: "https://www.perplexity.ai/hub/blog/intelligence-architecture",
        title: "The emerging computer architecture of intelligence",
        author: "Perplexity Frontier Research",
        publishedDate: "2026-12-17T00:00:00.000Z",
        image: "https://cdn.sanity.io/images/example.png",
        text: [
          "The emerging computer architecture of intelligence",
          "",
          "# The emerging computer architecture of intelligence",
          "",
          "We are entering an age of abundant intelligence. Model families that once stumbled over basic arithmetic now solve seminal problems in math and physics.",
        ].join("\n"),
      },
      "https://www.perplexity.ai/hub/blog/intelligence-architecture",
    );

    expect(article).not.toBeNull();
    expect(article?.title).toBe(
      "The emerging computer architecture of intelligence",
    );
    expect(article?.source).toBe("perplexity.ai");
    expect(article?.author).toBe("Perplexity Frontier Research");
    expect(article?.imageUrl).toBe("https://cdn.sanity.io/images/example.png");
    expect(article?.publishedAt).toBe(Date.parse("2026-12-17T00:00:00.000Z"));
    expect(article?.bodyHtml.startsWith("We are entering")).toBe(true);
    expect(article?.wordCount).toBeGreaterThan(20);
  });

  test("replaces generic site title like Medium with first markdown heading", () => {
    const article = formatExaContentsItem(
      {
        url: "https://copyconstruct.medium.com/how-to-debug-123",
        title: "Medium",
        author: "Cindy Sridharan",
        text: [
          "# How to Effectively Debug When You No Longer Understand the Code",
          "",
          "Debugging complex distributed systems requires forming falsifiable hypotheses rather than guessing blindly at symptoms across dozens of microservices.",
        ].join("\n"),
      },
      "https://copyconstruct.medium.com/how-to-debug-123",
    );

    expect(article?.title).toBe(
      "How to Effectively Debug When You No Longer Understand the Code",
    );
    expect(article?.source).toBe("copyconstruct.medium.com");
    expect(article?.bodyHtml.startsWith("Debugging complex")).toBe(true);
  });

  test("rejects empty or tiny stub responses and respects error statuses", () => {
    const mapped = mapExaContentsResponse(
      {
        statuses: [
          { id: "https://ok.example.com/post", status: "success" },
          { id: "https://fail.example.com/post", status: "error" },
          { id: "https://tiny.example.com/post", status: "success" },
        ],
        results: [
          {
            id: "https://ok.example.com/post",
            url: "https://ok.example.com/post",
            title: "Good Post",
            text: "A sufficiently long and informative article body explaining how content extraction fallbacks improve reliability for bookmark readers.",
          },
          {
            id: "https://fail.example.com/post",
            url: "https://fail.example.com/post",
            title: "Blocked",
            text: "This should be ignored because statuses marked it as error even if text is non-empty.",
          },
          {
            id: "https://tiny.example.com/post",
            url: "https://tiny.example.com/post",
            title: "Stub",
            text: "Please sign in.",
          },
        ],
      },
      [
        "https://ok.example.com/post",
        "https://fail.example.com/post",
        "https://tiny.example.com/post",
      ],
    );

    expect(mapped.has("https://ok.example.com/post")).toBe(true);
    expect(mapped.has("https://fail.example.com/post")).toBe(false);
    expect(mapped.has("https://tiny.example.com/post")).toBe(false);
  });
});

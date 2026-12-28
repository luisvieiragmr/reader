import { describe, expect, test } from "vitest";
import { parseHTML } from "linkedom";
import {
  applyHighlights,
  buildDisjointSegments,
  collectTextNodes,
  resolveHighlightRange,
  unwrapHighlights,
} from "./highlight-anchoring";

function createArticle(html: string): Element {
  const { document } = parseHTML(`<article>${html}</article>`);
  return document.querySelector("article")!;
}

describe("resolveHighlightRange", () => {
  test("resolves exact offset match immediately", () => {
    const text = "Reading slowly helps ideas settle.";
    expect(
      resolveHighlightRange(text, {
        quote: "ideas settle",
        startOffset: 21,
        endOffset: 33,
      }),
    ).toEqual({ start: 21, end: 33 });
  });

  test("disambiguates repeated phrases using prefix and suffix context", () => {
    const text =
      "First time the quiet room felt small. Later, the quiet room felt expansive.";
    const secondStart = text.lastIndexOf("the quiet room");
    expect(
      resolveHighlightRange(text, {
        quote: "the quiet room",
        prefix: "Later, ",
        suffix: " felt expansive",
        startOffset: 0,
        endOffset: 14,
      }),
    ).toEqual({ start: secondStart, end: secondStart + "the quiet room".length });
  });

  test("matches quotes even when whitespace runs differ", () => {
    const text = "Paragraph one.\n\nParagraph two continues.";
    const resolved = resolveHighlightRange(text, {
      quote: "one. Paragraph two",
      startOffset: 0,
      endOffset: 10,
    });
    expect(resolved).not.toBeNull();
    expect(text.slice(resolved!.start, resolved!.end)).toBe(
      "one.\n\nParagraph two",
    );
  });

  test("matches quotes spanning a sentence boundary split into separate paragraphs", () => {
    const article = createArticle(
      "<p>First sentence ends here.</p><p>Second sentence starts here.</p>",
    );
    const { fullText } = collectTextNodes(article);
    const resolved = resolveHighlightRange(fullText, {
      quote: "ends here. Second sentence",
      startOffset: 15,
      endOffset: 41,
    });
    expect(resolved).not.toBeNull();
    expect(fullText.slice(resolved!.start, resolved!.end)).toBe(
      "ends here.Second sentence",
    );
  });
});

describe("buildDisjointSegments", () => {
  test("partitions overlapping highlights with newer priority winning", () => {
    const segments = buildDisjointSegments([
      { id: "a", color: "yellow", start: 0, end: 20, priority: 1 },
      { id: "b", color: "blue", start: 10, end: 30, priority: 2 },
    ]);
    expect(segments).toEqual([
      { id: "a", color: "yellow", start: 0, end: 10 },
      { id: "b", color: "blue", start: 10, end: 30 },
    ]);
  });
});

describe("applyHighlights and unwrapHighlights", () => {
  test("wraps highlights across inline formatting and unwraps cleanly back to original text", () => {
    const article = createArticle(
      "<p>Hello <strong>bold world</strong> and <em>quiet</em> readers.</p>",
    );
    const originalHtml = article.innerHTML;
    const { fullText } = collectTextNodes(article);
    const quote = "bold world and quiet";
    const start = fullText.indexOf(quote);

    applyHighlights(article, [
      {
        _id: "hl_1",
        quote,
        startOffset: start,
        endOffset: start + quote.length,
        color: "blue",
      },
    ]);

    const marks = Array.from(article.querySelectorAll("mark[data-highlight-id]"));
    expect(marks.length).toBe(3);
    expect(marks.map((m) => m.textContent).join("")).toBe("bold world and quiet");
    expect(marks.every((m) => m.getAttribute("data-highlight-id") === "hl_1")).toBe(
      true,
    );
    expect(
      marks.every((m) => m.getAttribute("data-highlight-color") === "blue"),
    ).toBe(true);
    expect(collectTextNodes(article).fullText).toBe(fullText);

    unwrapHighlights(article);
    expect(article.querySelectorAll("mark[data-highlight-id]").length).toBe(0);
    expect(article.innerHTML).toBe(originalHtml);
  });

  test("handles multiple highlights inside a single text node and overlapping ranges", () => {
    const article = createArticle(
      "<p>Alpha beta gamma delta epsilon zeta.</p>",
    );
    const { fullText } = collectTextNodes(article);

    applyHighlights(article, [
      {
        _id: "hl_1",
        quote: "Alpha beta",
        startOffset: 0,
        endOffset: 10,
        color: "yellow",
        updatedAt: 1,
      },
      {
        _id: "hl_2",
        quote: "delta epsilon",
        startOffset: fullText.indexOf("delta epsilon"),
        endOffset: fullText.indexOf("delta epsilon") + "delta epsilon".length,
        color: "green",
        updatedAt: 2,
      },
    ]);

    const marks = Array.from(article.querySelectorAll("mark[data-highlight-id]"));
    expect(marks.map((m) => [m.getAttribute("data-highlight-id"), m.textContent])).toEqual([
      ["hl_1", "Alpha beta"],
      ["hl_2", "delta epsilon"],
    ]);
    expect(collectTextNodes(article).fullText).toBe(fullText);
  });

  test("skips data-highlight-ignore figures so inline visuals preserve identical highlight offsets", () => {
    const plain = createArticle(
      "<section><p>First section prose.</p></section><section><p>Second section conclusion.</p></section>",
    );
    const illustrated = createArticle(
      '<section><p>First section prose.</p></section><figure data-highlight-ignore="true"><h3>Visual Explainer</h3><p>Diagram caption text that must not shift offsets.</p></figure><section><p>Second section conclusion.</p></section>',
    );

    const plainText = collectTextNodes(plain).fullText;
    const illustratedText = collectTextNodes(illustrated).fullText;
    expect(illustratedText).toBe(plainText);

    const quote = "Second section conclusion";
    const start = plainText.indexOf(quote);
    applyHighlights(illustrated, [
      {
        _id: "hl_after_fig",
        quote,
        startOffset: start,
        endOffset: start + quote.length,
        color: "green",
      },
    ]);

    const marks = Array.from(illustrated.querySelectorAll("mark[data-highlight-id]"));
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe(quote);
    expect(illustrated.querySelector("figure mark")).toBeNull();
  });
});

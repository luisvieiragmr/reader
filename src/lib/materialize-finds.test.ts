// @vitest-environment node
import { expect, test, vi } from "vitest";
import type { ExtractedArticle } from "./extract-article";
import {
  materializeFinds,
  uniqueFindUrls,
  type MaterializedArticle,
} from "./materialize-finds";

function fakeExtracted(url: string): ExtractedArticle {
  return {
    url,
    title: `Title for ${url}`,
    bodyHtml: "Article body content.",
    wordCount: 3,
    source: new URL(url).hostname.replace(/^www\./, ""),
  };
}

test("skips URLs already in knownUrls before calling extractArticle", async () => {
  const extract = vi.fn(async (url: string) => fakeExtracted(url));
  const saved: MaterializedArticle[] = [];

  const added = await materializeFinds(
    [
      "https://www.example.com/already-seen",
      "https://example.com/dismissed-post#comments",
      "https://example.com/brand-new",
      "https://www.example.com/brand-new",
    ],
    async (article) => {
      saved.push(article);
      return { added: true };
    },
    {
      knownUrls: [
        "https://example.com/already-seen",
        "https://example.com/dismissed-post",
      ],
      extract,
    },
  );

  expect(added).toBe(1);
  expect(extract).toHaveBeenCalledTimes(1);
  expect(extract).toHaveBeenCalledWith("https://example.com/brand-new");
  expect(saved).toHaveLength(1);
  expect(saved[0]?.url).toBe("https://example.com/brand-new");
  expect("score" in (saved[0] ?? {})).toBe(false);
});

test("forwards score from item objects and options.scores map/record to save()", async () => {
  const extract = vi.fn(async (url: string) => fakeExtracted(url));
  const saved: MaterializedArticle[] = [];

  const added = await materializeFinds(
    [
      { url: "https://a.example.com/one", score: 0.91 },
      "https://www.b.example.com/two",
      { url: "https://c.example.com/three" },
    ],
    async (article) => {
      saved.push(article);
      return { added: true };
    },
    {
      scores: new Map([
        ["https://b.example.com/two", 0.77],
        ["https://c.example.com/three", 0.62],
      ]),
      extract,
    },
  );

  expect(added).toBe(3);
  const byUrl = new Map(saved.map((article) => [article.url, article.score]));
  expect(byUrl.get("https://a.example.com/one")).toBe(0.91);
  expect(byUrl.get("https://b.example.com/two")).toBe(0.77);
  expect(byUrl.get("https://c.example.com/three")).toBe(0.62);
});

test("continues when one extraction fails and counts only newly added saves", async () => {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const extract = vi.fn(async (url: string) => {
    if (url.includes("broken")) {
      throw new Error("publisher timeout");
    }
    return fakeExtracted(url);
  });

  const added = await materializeFinds(
    [
      { url: "https://example.com/broken", score: 0.8 },
      { url: "https://example.com/good-new", score: 0.7 },
      { url: "https://example.com/good-existing", score: 0.6 },
    ],
    async (article) => ({
      added: article.url.endsWith("/good-new"),
    }),
    { extract },
  );

  errorSpy.mockRestore();
  expect(added).toBe(1);
  expect(extract).toHaveBeenCalledTimes(3);
});

test("uniqueFindUrls normalizes and deduplicates URLs", () => {
  expect(
    uniqueFindUrls([
      "https://www.example.com/post#top",
      "https://example.com/post",
      "javascript:alert(1)",
      "https://other.dev/a",
    ]),
  ).toEqual(["https://example.com/post", "https://other.dev/a"]);
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { extractCapturedXArticle } from "../../src/lib/captured-x-article";

const script = readFileSync(new URL("./capture-x-article.js", import.meta.url), "utf8");
const fixture = readFileSync(new URL("./fixtures/x-article.html", import.meta.url), "utf8");
const url = "https://x.com/lgrammel/status/2130963806859796921";
type Capture = { error?: string; title?: string; html?: string; url?: string; author?: string };

function page(html = fixture, href = url) {
  const { document } = parseHTML(html);
  const location = { href };
  const context = createContext({
    document, location, URL, Date, setTimeout,
    getComputedStyle: (element: HTMLElement) => ({
      display: element.style.display || "block",
      visibility: element.style.visibility || "visible",
    }),
  });
  runInContext(script, context);
  return { document, location, capture: context.captureXArticle as (url: string) => Promise<Capture> };
}

async function finish(pending: Promise<Capture>) {
  await vi.runAllTimersAsync();
  return pending;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("captures all article chunks and converts them to Markdown without page chrome", async () => {
  const { capture, document } = page();
  const original = document.toString();
  const result = await finish(capture(url));
  expect(result.error).toBeUndefined();
  expect(result.author).toBe("Lars Grammel");
  expect(result.html).not.toMatch(/script|style=|class=|private|Hidden|Share this|A reply|Navigation/);
  expect(document.toString()).toBe(original); // Extraction never modifies the live page.
  const article = extractCapturedXArticle(result, url);
  expect(article.title).toBe("Building reliable readers");
  expect(article.bodyHtml).toContain("### Preserve the structure");
  expect(article.bodyHtml).toContain("**headings**");
  expect(article.bodyHtml).toContain("*emphasis*");
  expect(article.bodyHtml).toContain("https://x.com/lgrammel/articles");
  expect(article.bodyHtml).toContain("![A capture diagram](https://pbs.twimg.com/media/example.jpg)");
  expect(article.bodyHtml).toContain("```\nconst complete = true;\nsave(complete);\n```");
  expect(article.bodyHtml).toContain("The final paragraph");
  expect(article.publishedAt).toBe(Date.parse("2026-12-10T09:52:17.000Z"));
});

test("handles focus mode and canonicalizes it to the original post", async () => {
  const focusUrl = url.replace("/status/", "/article/");
  const { capture } = page(fixture.replaceAll(url, focusUrl).replaceAll("<article>", "<section>").replaceAll("</article>", "</section>"), focusUrl);
  const result = await finish(capture(focusUrl));
  expect(extractCapturedXArticle(result, focusUrl).url).toBe(url);
});

test("handles the signed-in Draft.js layout and its cover image", async () => {
  const { capture } = page(`<article data-testid="tweet">
    <a href="/lgrammel">Lars Grammel</a>
    <article data-testid="twitterArticleReadView">
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/cover.jpg" alt="Cover"></div>
      <div data-testid="twitter-article-title">Building reliable readers</div>
      <div data-testid="twitterArticleRichTextView">
        <h2 class="longform-header-two">A section</h2>
        <div class="public-DraftStyleDefault-block"><span style="font-weight: bold">Reliable capture</span> preserves complete paragraphs from a loaded article, with their headings and inline formatting, while leaving replies and unrelated navigation out of the saved copy.</div>
      </div>
    </article>
    <a href="${url}">Published today</a>
  </article>`);
  const result = await finish(capture(url));
  const article = extractCapturedXArticle(result, url);
  expect(article.bodyHtml).toContain("## A section");
  expect(article.bodyHtml).toContain("**Reliable capture**");
  expect(article.bodyHtml).toContain("![Cover](https://pbs.twimg.com/media/cover.jpg)");
});

test("waits for the body to load and stabilize before returning", async () => {
  const { document, capture } = page();
  const body = document.querySelector('[data-article-part="body"]')!;
  const content = body.innerHTML;
  body.innerHTML = "<p>Loading</p>";
  setTimeout(() => { body.innerHTML = content; }, 1000);
  setTimeout(() => { body.innerHTML += "<p>Late final paragraph.</p>"; }, 1500);
  const result = await finish(capture(url));
  expect(result.html).toContain("Late final paragraph.");
});

test.each([
  "<article><h1>Preview</h1><p>A preview card is not the full article.</p></article>",
  "<main><h1>Sign in to X</h1></main>",
  fixture.replace('data-article-part="body"', 'data-preview="body"'),
  fixture.replace('data-article-part="body"', 'data-article-part="body" aria-busy="true"'),
  fixture.replace("<main>", '<main style="display: none">'),
  fixture.replaceAll("2130963806859796921", "9999999999999999999"),
])("rejects previews, login pages, loading bodies and stale content", async (html) => {
  const { capture } = page(html);
  expect((await finish(capture(url))).error).toContain("Open the full X article");
});

test("rejects a quoted article belonging to another post", async () => {
  const { capture } = page(fixture.replace('href="/lgrammel/status/2130963806859796921"', 'href="/someone/status/999"'));
  expect((await finish(capture(url))).error).toContain("Open the full X article");
});

test("aborts when the tab navigates during capture", async () => {
  const { capture, location } = page();
  setTimeout(() => { location.href = "https://x.com/home"; }, 250);
  expect((await finish(capture(url))).error).toContain("page changed");
});

test.each(["https://twitter.com/lgrammel/status/2130963806859796921?s=20", "https://mobile.x.com/lgrammel/status/2130963806859796921#top", "https://x.com/i/article/123456"]) (
  "keeps browser and server URL matching consistent: %s", async (href) => {
    const { capture } = page(fixture.replaceAll(url, href).replaceAll("<article>", "<section>").replaceAll("</article>", "</section>"), href);
    const result = await finish(capture(href));
    expect(result.error).toBeUndefined();
    expect(() => extractCapturedXArticle(result, href)).not.toThrow();
  },
);

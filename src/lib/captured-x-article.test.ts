// @vitest-environment node
import { expect, test } from "vitest";
import { extractCapturedXArticle, MAX_SAFARI_ARTICLE_REQUEST_BYTES } from "./captured-x-article";
import { readSafariJson } from "./safari-connection";

const url = "https://x.com/lgrammel/status/2130963806859796921";
const text = "Readers need complete and accurate article bodies. This paragraph contains meaningful article text, and should remain readable after every unsafe element and attribute has been removed.";
const capture = { kind: "x-article", url, title: "A captured article", html: `<p>${text}</p>` };

test("sanitizes hostile captures independently of the extension", () => {
  const article = extractCapturedXArticle({ ...capture, html: `<p onclick="steal()">${text}</p>
    <script>private-secret</script><style>private-secret</style>
    <iframe src="https://example.com">private-secret</iframe>
    <svg><text>private-secret</text></svg><form>private-secret</form>
    <p hidden>private-secret</p><p aria-hidden="true">private-secret</p>
    <img src="javascript:steal()" onerror="steal()"><img src="data:image/png;base64,abc">
    <a href="javascript:steal()">Unsafe link</a>
    <a href="/lgrammel/articles">Safe link</a>
    <img src="https://pbs.twimg.com/media/photo.jpg" alt="Photo" onload="steal()">
    <custom-element data-secret="private-secret">Plain text</custom-element>` }, url);
  expect(article.bodyHtml).not.toMatch(/private-secret|steal|javascript:|data:image|onclick|onload|custom-element/);
  expect(article.bodyHtml).toContain(text);
  expect(article.bodyHtml).toContain("[Safe link](https://x.com/lgrammel/articles)");
  expect(article.bodyHtml).toContain("![Photo](https://pbs.twimg.com/media/photo.jpg)");
  expect(article.bodyHtml).toContain("Plain text");
});

test.each(["", "<p>Loading</p>", "<img src='https://pbs.twimg.com/media/image.jpg'>", `<script>${text}</script>`, `<p>${capture.title}</p>`])(
  "rejects empty or non-article content", (html) => {
    expect(() => extractCapturedXArticle({ ...capture, html }, url)).toThrow();
  },
);

test.each([
  { ...capture, url: "https://x.com/someone/status/123" },
  { ...capture, url: "https://x.com.evil.example/lgrammel/status/2130963806859796921" },
  { ...capture, title: " " },
  { ...capture, publishedAt: "yesterday" },
  { ...capture, html: {} },
  { ...capture, kind: "page" },
])("rejects malformed or mismatched captures", (invalid) => {
  expect(() => extractCapturedXArticle(invalid, url)).toThrow();
});

test("bounds stored text by UTF-8 bytes without truncation", () => {
  expect(() => extractCapturedXArticle({ ...capture, html: `<p>${"読".repeat(240_000)}</p>` }, url))
    .toThrow("too large");
});

function request(body: string) {
  return new Request("https://reader.example/api/extension/articles", { method: "POST", body });
}

test("accepts article-sized requests without increasing the connection endpoint limit", async () => {
  const body = JSON.stringify({ ...capture, html: `<p>${text.repeat(200)}</p>` });
  await expect(readSafariJson(request(body))).rejects.toMatchObject({ status: 413 });
  expect(await readSafariJson(request(body), MAX_SAFARI_ARTICLE_REQUEST_BYTES)).toMatchObject({ title: capture.title });
});

test("enforces the actual streamed bytes even without Content-Length", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"html":"'));
      controller.enqueue(new Uint8Array(MAX_SAFARI_ARTICLE_REQUEST_BYTES));
      controller.close();
    },
  });
  const streamed = new Request("https://reader.example", { method: "POST", body: stream, duplex: "half" } as RequestInit);
  await expect(readSafariJson(streamed, MAX_SAFARI_ARTICLE_REQUEST_BYTES)).rejects.toMatchObject({ status: 413 });
});

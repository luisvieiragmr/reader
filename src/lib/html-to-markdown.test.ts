// @vitest-environment node
import { expect, test } from "vitest";
import { htmlToMarkdown, isHtmlBody } from "./html-to-markdown";

test("keeps tables, separates labels, and fences preformatted divs", () => {
  const markdown = htmlToMarkdown(`
    <div class="sd-old"><small>Traditional</small>An idea passes through backlog entries.</div>
    <table><thead><tr><th>Stage</th><th>AI-native SDLC</th></tr></thead>
    <tbody><tr><td>Plan</td><td>Captured in <code>intent.md</code></td></tr></tbody></table>
    <div style="white-space:pre">{ "deny": [] }</div>
    <pre><code># Intent</code></pre>
    <p>See <a href="javascript:alert(1)">this</a> and <a href="https://claude.com/code">Claude</a>.</p>
    <script>alert(1)</script>
  `);

  expect(markdown).toContain("**Traditional**\n\nAn idea passes through backlog entries.");
  expect(markdown).toContain("| Stage | AI-native SDLC");
  expect(markdown).toContain("`intent.md`");
  expect(markdown).toContain("```\n{ \"deny\": [] }\n```");
  expect(markdown).toContain("```\n# Intent\n```");
  expect(markdown).toContain("[Claude](https://claude.com/code)");
  expect(markdown).not.toContain("javascript:");
  expect(markdown).not.toContain("alert(1)");
  expect(markdown).toContain("See this and");
});

test("drops heading permalinks that would stick to the title", () => {
  const markdown = htmlToMarkdown(
    `<h3><a href="https://example.com/post#section"><span>Copy link to heading</span></a>Browse traces</h3>`,
  );
  expect(markdown).toBe("### Browse traces");
  expect(markdown).not.toContain("Copy link");
});

test("detects stored html without treating markdown as html", () => {
  expect(isHtmlBody("<p>Hello</p>")).toBe(true);
  expect(isHtmlBody("## Plan\n\nAn idea.")).toBe(false);
});

test("strips screen-reader window notices, word joiners, and leading link whitespace", () => {
  const markdown = htmlToMarkdown(
    `<p>Built in<a href="https://example.com/ohio"> Ohio\u2060<span>(opens in a new window)</span></a> and <a href="https://example.com/ny"> New York </a>today.</p>`,
  );
  expect(markdown).toBe(
    "Built in [Ohio](https://example.com/ohio) and [New York](https://example.com/ny) today.",
  );
  expect(markdown).not.toContain("opens in a new window");
  expect(markdown).not.toContain("\u2060");
});

test("does not insert spaces before punctuation when trimming trailing link whitespace", () => {
  const markdown = htmlToMarkdown(
    `<p>Read the <a href="https://example.com/report">report <span>(opens in a new tab)</span> </a>.</p>`,
  );
  expect(markdown).toBe("Read the [report](https://example.com/report).");
});

test("encodes parentheses, spaces, and alt brackets in image markdown and preserves linked images", () => {
  const markdown = htmlToMarkdown(`
    <figure>
      <a href="https://example.com/full.png">
        <img src="https://example.com/Diagram%201-@2x (2).png" alt="Figure [1]\noverview">
      </a>
    </figure>
    <p><a href="javascript:alert(1)"><img src="https://example.com/safe.png" alt="Safe"></a></p>
    <p><img src="https://example.com/chart-100%-done.png" alt="Percent"></p>
  `);

  expect(markdown).toContain(
    "[![Figure \\[1\\] overview](https://example.com/Diagram%201-@2x%20%282%29.png)](https://example.com/full.png)",
  );
  expect(markdown).toContain("![Safe](https://example.com/safe.png)");
  expect(markdown).not.toContain("javascript:");
  expect(markdown).toContain("![Percent](https://example.com/chart-100%-done.png)");
});

test("falls back to lazy attributes, srcset with CDN commas, and picture sources", () => {
  const markdown = htmlToMarkdown(`
    <picture>
      <source type="image/webp" srcset="https://substackcdn.com/image/fetch/w_424,c_limit,f_webp/https%3A%2F%2Fexample.com%2Fa.png 424w, https://substackcdn.com/image/fetch/w_1456,c_limit,f_webp/https%3A%2F%2Fexample.com%2Fa.png 1456w">
      <img src="data:image/svg+xml,%3Csvg/%3E" alt="Grid">
    </picture>
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-lazy-src="https://example.com/lazy.jpg" alt="Lazy">
  `);

  expect(markdown).toContain(
    "![Grid](https://substackcdn.com/image/fetch/w_1456,c_limit,f_webp/https%3A%2F%2Fexample.com%2Fa.png)",
  );
  expect(markdown).toContain("![Lazy](https://example.com/lazy.jpg)");
});

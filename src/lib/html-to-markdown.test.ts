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

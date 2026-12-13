// @vitest-environment node
import { expect, test } from "vitest";
import { extractArticle, extractArticleFromHtml } from "./extract-article";

const PROSE =
  "Modern software systems depend on careful observability, disciplined architecture, and clear empirical feedback loops that let teams verify changes quickly without sacrificing reliability or long-term maintainability across distributed services.";

function wrapArticlePage(innerBody: string, extraChrome = ""): string {
  return `<!doctype html>
<html>
  <head><title>Deep Systems Engineering</title></head>
  <body>
    <header class="site-header">
      <nav><img src="https://example.com/nav-logo.png" alt="Site Logo"></nav>
    </header>
    ${extraChrome}
    <main>
      <article class="post-body">
        <h1>Deep Systems Engineering</h1>
        <p>${PROSE}</p>
        <p>${PROSE}</p>
        ${innerBody}
        <p>${PROSE}</p>
        <p>${PROSE}</p>
      </article>
    </main>
    <footer class="site-footer">
      <div class="social-media"><img src="https://example.com/x-icon.png" alt="Social"></div>
    </footer>
  </body>
</html>`;
}

test("keeps Substack-style captioned-image-container figures whose captions contain links", async () => {
  const html = wrapArticlePage(`
    <div class="captioned-image-container">
      <figure>
        <a class="image-link" href="https://cdn.example.com/grid-1.png">
          <div class="image2-inset">
            <picture>
              <source type="image/webp" srcset="https://cdn.example.com/w_424,c_limit/grid-1.webp 424w, https://cdn.example.com/w_1456,c_limit/grid-1.webp 1456w">
              <img src="https://cdn.example.com/grid-1.png" alt="First diagram">
            </picture>
          </div>
        </a>
        <figcaption><em>Source: <a href="https://commons.wikimedia.org/wiki/File:Grid1.jpg">Wikimedia Commons</a></em></figcaption>
      </figure>
    </div>
    <p>${PROSE}</p>
    <div class="captioned-image-container">
      <figure>
        <a class="image-link" href="https://cdn.example.com/grid-2.png">
          <div class="image2-inset">
            <picture>
              <img src="https://cdn.example.com/grid-2.png" alt="Second diagram">
            </picture>
          </div>
        </a>
        <figcaption><em>Source: <a href="https://commons.wikimedia.org/wiki/File:Grid2.jpg">Wikimedia Commons</a></em></figcaption>
      </figure>
    </div>
  `);

  const article = await extractArticleFromHtml(html, "https://example.com/post");
  expect(article.bodyHtml).toContain("https://cdn.example.com/grid-1.png");
  expect(article.bodyHtml).toContain("https://cdn.example.com/grid-2.png");
  expect(article.bodyHtml).not.toContain("nav-logo.png");
  expect(article.bodyHtml).not.toContain("x-icon.png");
});

test("keeps Tailwind figures referencing var(--header-h) and unwraps /_next/image proxies", async () => {
  const html = wrapArticlePage(`
    <figure class="max-w-container w-full scroll-mt-[calc(var(--page-top-space,var(--header-h))+var(--toc-button-h))]">
      <div class="group relative overflow-hidden">
        <img
          alt="Precision-recall curve"
          src="/_next/image?url=https%3A%2F%2Fcdn.example.com%2Fcharts%2Fpareto.png&amp;w=1920&amp;q=90"
        >
      </div>
      <figcaption>Precision-recall curve across models.</figcaption>
    </figure>
  `);

  const article = await extractArticleFromHtml(html, "https://example.com/post");
  expect(article.bodyHtml).toContain(
    "![Precision-recall curve](https://cdn.example.com/charts/pareto.png)",
  );
  expect(article.bodyHtml).not.toContain("/_next/image");
});

test("keeps CMS media-class image blocks without pulling in social or related media", async () => {
  const html = wrapArticlePage(
    `
    <div class="dynamic_media glue-grid__col">
      <div class="dynamic_media__item">
        <div>
          <picture class="media__image">
            <source media="(min-width: 768px)" srcset="https://cdn.example.com/dca-network.png">
            <img src="https://cdn.example.com/dca-network.png" alt="Network comparison">
          </picture>
        </div>
      </div>
      <div class="caption"><p><i>Comparison between standard residual connections and DCA.</i></p></div>
    </div>
  `,
    `<section class="related-posts"><div class="related-media"><img src="https://example.com/related-card.jpg" alt="Related"></div></section>`,
  );

  const article = await extractArticleFromHtml(html, "https://example.com/post");
  expect(article.bodyHtml).toContain(
    "![Network comparison](https://cdn.example.com/dca-network.png)",
  );
  expect(article.bodyHtml).not.toContain("related-card.jpg");
});

test("keeps multi-figure grid galleries that Readability otherwise drops for p-to-img ratio", async () => {
  const html = wrapArticlePage(`
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px">
      <figure><img src="/imgs/shot-1.jpg" alt="Shot 1"><figcaption>First</figcaption></figure>
      <figure><img src="/imgs/shot-2.jpg" alt="Shot 2"><figcaption>Second</figcaption></figure>
      <figure><img src="/imgs/shot-3.jpg" alt="Shot 3"><figcaption>Third</figcaption></figure>
    </div>
  `);

  const article = await extractArticleFromHtml(html, "https://example.com/post");
  expect(article.bodyHtml).toContain("![Shot 1](https://example.com/imgs/shot-1.jpg)");
  expect(article.bodyHtml).toContain("![Shot 2](https://example.com/imgs/shot-2.jpg)");
  expect(article.bodyHtml).toContain("![Shot 3](https://example.com/imgs/shot-3.jpg)");
});

test("promotes lazy data attributes, leading noscript images, and drops placeholder siblings", async () => {
  const html = wrapArticlePage(`
    <figure>
      <noscript><img src="/imgs/noscript-diagram.webp" alt="Workflow"></noscript>
      <img src="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'/%3E" alt="Workflow">
    </figure>
    <p>${PROSE}</p>
    <div class="image-frame">
      <img data-image-placeholder="" src="data:image/bmp;base64,Qk32" alt="">
      <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-lazy-src="/imgs/lazy-photo.jpg" alt="Lazy photo">
    </div>
  `);

  const article = await extractArticleFromHtml(html, "https://example.com/post");
  expect(article.bodyHtml).toContain(
    "![Workflow](https://example.com/imgs/noscript-diagram.webp)",
  );
  expect(article.bodyHtml).toContain(
    "![Lazy photo](https://example.com/imgs/lazy-photo.jpg)",
  );
});

test("extractArticle uses SSRF-safe fetchPublicArticle by default and rejects private/local URLs", async () => {
  await expect(extractArticle("http://127.0.0.1/secret")).rejects.toThrow(
    "Use a public HTTP or HTTPS article URL.",
  );
  await expect(extractArticle("http://localhost/admin")).rejects.toThrow(
    "Use a public HTTP or HTTPS article URL.",
  );
  await expect(extractArticle("http://169.254.169.254/latest/meta-data")).rejects.toThrow(
    "Use a public HTTP or HTTPS article URL.",
  );
});

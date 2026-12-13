import { expect, test } from "vitest";
import {
  collectArticleLinks,
  hasArticlePath,
  matchesTopics,
} from "./article-links";

const sources = ["news.ycombinator.com", "lobste.rs", "engineeringblogs.xyz"];

test("a Hacker News story keeps the outbound article, not the discussion", () => {
  const links = collectArticleLinks({
    sourceHosts: sources,
    topics: ["AI", "TypeScript", "games"],
    pages: [
      {
        url: "https://news.ycombinator.com/item?id=50323088",
        title: "The AI cost of JavaScript frameworks | Hacker News",
        highlights: ["The AI cost of JavaScript frameworks (nolanlawson.com)"],
        links: [
          "https://nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
          "https://news.ycombinator.com/from?site=nolanlawson.com",
          "https://news.ycombinator.com/user?id=luu",
          "https://hn.algolia.com/?query=frameworks",
        ],
      },
    ],
  });

  expect(links).toEqual([
    {
      url: "https://nolanlawson.com/2026/10/28/the-ai-cost-of-javascript-frameworks/",
      host: "nolanlawson.com",
      title: "The AI cost of JavaScript frameworks",
      excerpt: "The AI cost of JavaScript frameworks (nolanlawson.com)",
    },
  ]);
});

test("a source homepage keeps only outbound articles whose title matches a topic", () => {
  const links = collectArticleLinks({
    sourceHosts: sources,
    topics: ["AI", "TypeScript", "Node.js", "games"],
    pages: [
      {
        url: "https://engineeringblogs.xyz/",
        title: "Engineering Blogs",
        highlights: [
          "Dropbox How AI-assisted development helped us build the new Dropbox experience",
          "Red Hat What's new in network observability 1.12",
          "Toptal Build a Production-ready REST API With Express.js and TypeScript",
        ],
        links: [
          "https://blogs.dropbox.com/tech/",
          "https://dropbox.tech/machine-learning/how-ai-assisted-development-helped-us-build-the-new-dropbox-experience",
          "https://developers.redhat.com/blog/",
          "https://developers.redhat.com/articles/2026/11/05/whats-new-network-observability-112",
          "https://www.toptal.com/developers/blog/",
          "https://www.toptal.com/blog/build-a-production-ready-rest-api-with-express-and-typescript",
        ],
      },
    ],
  });

  expect(links.map((link) => link.host)).toEqual([
    "dropbox.tech",
    "toptal.com",
  ]);
  expect(links[0]?.title).toMatch(/AI-assisted development/i);
  expect(links[1]?.title).toMatch(/TypeScript/i);
});

test("short topics do not match inside unrelated words", () => {
  expect(matchesTopics("available programmers", ["AI", "games"])).toBe(false);
  expect(matchesTopics("a Mario Galaxy game in TypeScript", ["games", "TypeScript"])).toBe(
    true,
  );
  expect(matchesTopics("Node.js and Next.js", ["Node.js", "Next.js"])).toBe(true);
});

test("direct publication article search results keep same-host article URLs instead of cited outbound links", () => {
  const links = collectArticleLinks({
    sourceHosts: ["simonwillison.net", "stripe.com", "overreacted.io"],
    topics: ["AI", "TypeScript", "SQLite", "React"],
    pages: [
      {
        url: "https://simonwillison.net/2026/Dec/10/sqlite-ai-embeddings/",
        title: "Using SQLite for Local AI Embeddings",
        highlights: ["How to build fast hybrid search with SQLite and local AI models."],
        links: [
          "https://github.com/asg017/sqlite-vec",
          "https://sqlite.org/fts5.html",
        ],
        publishedAt: 1796900000000,
      },
      {
        url: "https://overreacted.io/a-chain-reaction/",
        title: "A Chain Reaction in React",
        highlights: ["Tracing state transitions through React components."],
        links: ["https://react.dev/learn/render-and-commit"],
      },
    ],
  });

  expect(links).toEqual([
    {
      url: "https://simonwillison.net/2026/Dec/10/sqlite-ai-embeddings/",
      host: "simonwillison.net",
      title: "Using SQLite for Local AI Embeddings",
      excerpt: "How to build fast hybrid search with SQLite and local AI models.",
      publishedAt: 1796900000000,
    },
    {
      url: "https://overreacted.io/a-chain-reaction/",
      host: "overreacted.io",
      title: "A Chain Reaction in React",
      excerpt: "Tracing state transitions through React components.",
    },
  ]);
});

test("direct publication listing pages keep same-host article links and skip index/tag/external links", () => {
  const links = collectArticleLinks({
    sourceHosts: ["stripe.com", "simonwillison.net"],
    sourceKinds: {
      "stripe.com": "publication",
      "simonwillison.net": "publication",
    },
    topics: ["TypeScript", "AI", "API"],
    pages: [
      {
        url: "https://stripe.com/blog",
        title: "Stripe Blog",
        highlights: [
          "Designing resilient payment API versions at scale",
          "Migrating our dashboard to TypeScript strict mode",
          "How we redesigned office cafeterias",
        ],
        links: [
          "https://stripe.com/blog",
          "https://stripe.com/blog/",
          "https://stripe.com/tags/engineering",
          "https://stripe.com/about",
          "https://stripe.com/blog/designing-resilient-payment-api-versions",
          "https://stripe.com/blog/migrating-dashboard-typescript-strict-mode",
          "https://stripe.com/blog/how-we-redesigned-office-cafeterias",
          "https://external-partner.example.com/blog/ai-partner-announcement",
        ],
      },
    ],
  });

  expect(links.map((link) => link.url)).toEqual([
    "https://stripe.com/blog/designing-resilient-payment-api-versions",
    "https://stripe.com/blog/migrating-dashboard-typescript-strict-mode",
  ]);
  expect(links[0]?.host).toBe("stripe.com");
  expect(links[1]?.title).toMatch(/TypeScript/i);
});

test("custom source marked as aggregator via sourceKinds keeps outbound extraction behavior", () => {
  const links = collectArticleLinks({
    sourceHosts: ["curated.example.org"],
    sourceKinds: { "curated.example.org": "aggregator" },
    topics: ["Rust"],
    pages: [
      {
        url: "https://curated.example.org/",
        title: "Curated Links",
        highlights: ["Async Rust cancellation patterns (systems.dev)"],
        links: [
          "https://curated.example.org/posts/editorial-note",
          "https://systems.dev/2026/async-rust-cancellation-patterns",
        ],
      },
    ],
  });

  expect(links).toEqual([
    {
      url: "https://systems.dev/2026/async-rust-cancellation-patterns",
      host: "systems.dev",
      title: "Async Rust cancellation patterns",
    },
  ]);
});

test("handles malformed percent-encoding in URL slugs without throwing URIError", () => {
  const links = collectArticleLinks({
    sourceHosts: ["example.com"],
    topics: ["Rust"],
    pages: [
      {
        url: "https://example.com/posts/100%-fast-rust",
        title: "",
      },
    ],
  });

  expect(links).toEqual([
    {
      url: "https://example.com/posts/100%-fast-rust",
      host: "example.com",
      title: "100% fast rust",
    },
  ]);
});

test("hasArticlePath rejects pagination, tag, category, author, and feed paths at any depth", () => {
  expect(hasArticlePath("https://example.com/blog/page/2")).toBe(false);
  expect(hasArticlePath("https://example.com/blog/tag/rust")).toBe(false);
  expect(hasArticlePath("https://example.com/blog/tags/rust/page/2")).toBe(false);
  expect(hasArticlePath("https://example.com/en/blog/category/systems")).toBe(false);
  expect(hasArticlePath("https://example.com/blog/author/alice")).toBe(false);
  expect(hasArticlePath("https://example.com/blog/topic/databases")).toBe(false);
  expect(hasArticlePath("https://example.com/blog/feed/rss")).toBe(false);

  expect(hasArticlePath("https://example.com/blog/tag-systems-explained")).toBe(true);
  expect(hasArticlePath("https://example.com/2026/how-to-build-an-rss-reader")).toBe(true);
});

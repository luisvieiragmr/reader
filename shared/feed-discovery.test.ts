import { expect, test } from "vitest";
import { PUBLIC_ARTICLE_ACCEPT_HEADER } from "../src/lib/fetch-public-article";
import {
  classifySource,
  discoverFeedLinks,
  extractAggregatorHtmlItems,
  parseFeed,
  parseFeedDocument,
  pollSourceFeeds,
} from "./feed-discovery";

const NOW = Date.parse("2026-12-13T12:00:00Z");

test("parses RSS 2.0 feeds with CDATA, HTML descriptions, and dates", () => {
  const rss = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <channel>
      <title>Systems Blog</title>
      <item>
        <title><![CDATA[Designing Fast Storage &amp; Indexes]]></title>
        <link>https://www.systems.dev/posts/fast-storage</link>
        <description><![CDATA[<p>How <b>LSM trees</b> handle write amplification.</p>]]></description>
        <pubDate>Thu, 10 Dec 2026 15:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Guid Permalink Fallback</title>
        <guid isPermaLink="true">https://systems.dev/posts/guid-only</guid>
        <dc:date>2026-12-11T09:00:00Z</dc:date>
      </item>
    </channel>
  </rss>`;

  const parsed = parseFeedDocument(
    rss,
    "https://systems.dev/",
    "https://systems.dev/rss.xml",
  );
  expect(parsed?.format).toBe("rss");
  expect(parsed?.items).toEqual([
    {
      url: "https://systems.dev/posts/fast-storage",
      host: "systems.dev",
      title: "Designing Fast Storage & Indexes",
      excerpt: "How LSM trees handle write amplification.",
      publishedAt: Date.parse("Thu, 10 Dec 2026 15:00:00 GMT"),
      sourceUrl: "https://systems.dev/",
    },
    {
      url: "https://systems.dev/posts/guid-only",
      host: "systems.dev",
      title: "Guid Permalink Fallback",
      publishedAt: Date.parse("2026-12-11T09:00:00Z"),
      sourceUrl: "https://systems.dev/",
    },
  ]);
});

test("parses Atom feeds picking rel=alternate and resolving relative links", () => {
  const atom = `<?xml version="1.0" encoding="utf-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>Simon Willison</title>
    <entry>
      <title>SQLite &amp; Local AI Workflows</title>
      <link href="/2026/Dec/12/sqlite-ai/comments" rel="replies" />
      <link href="/2026/Dec/12/sqlite-ai/" rel="alternate" type="text/html" />
      <updated>2026-12-12T10:00:00Z</updated>
      <summary type="html">&lt;p&gt;Running embeddings inside SQLite.&lt;/p&gt;</summary>
    </entry>
  </feed>`;

  const parsed = parseFeedDocument(
    atom,
    "https://simonwillison.net/",
    "https://simonwillison.net/atom/everything/",
  );
  expect(parsed?.format).toBe("atom");
  expect(parsed?.items).toEqual([
    {
      url: "https://simonwillison.net/2026/Dec/12/sqlite-ai/",
      host: "simonwillison.net",
      title: "SQLite & Local AI Workflows",
      excerpt: "Running embeddings inside SQLite.",
      publishedAt: Date.parse("2026-12-12T10:00:00Z"),
      sourceUrl: "https://simonwillison.net/",
    },
  ]);
});

test("parses JSON Feed 1.1 and prefers external_url for known aggregators", () => {
  const jsonFeed = JSON.stringify({
    version: "https://jsonfeed.org/version/1.1",
    title: "Overreacted",
    items: [
      {
        id: "1",
        url: "https://overreacted.io/a-chain-reaction/",
        title: "A Chain Reaction",
        summary: "Tracing how React updates propagate.",
        date_published: "2026-12-08T12:00:00Z",
      },
    ],
  });

  expect(parseFeed(jsonFeed, "https://overreacted.io/")).toEqual([
    {
      url: "https://overreacted.io/a-chain-reaction/",
      host: "overreacted.io",
      title: "A Chain Reaction",
      excerpt: "Tracing how React updates propagate.",
      publishedAt: Date.parse("2026-12-08T12:00:00Z"),
      sourceUrl: "https://overreacted.io/",
    },
  ]);

  const aggregatorFeed = JSON.stringify({
    version: "https://jsonfeed.org/version/1.1",
    title: "Lobsters",
    items: [
      {
        id: "abc",
        url: "https://lobste.rs/s/abc/rust-async",
        external_url: "https://boats.gitlab.io/blog/post/rust-async/",
        title: "Rust Async Ergonomics",
        date_published: "2026-12-09T12:00:00Z",
      },
    ],
  });

  expect(parseFeed(aggregatorFeed, "https://lobste.rs/")).toEqual([
    {
      url: "https://boats.gitlab.io/blog/post/rust-async/",
      host: "boats.gitlab.io",
      title: "Rust Async Ergonomics",
      publishedAt: Date.parse("2026-12-09T12:00:00Z"),
      sourceUrl: "https://lobste.rs/",
    },
  ]);
});

test("discovers RSS, Atom, and JSON Feed alternate links while ignoring oEmbed", () => {
  const html = `<!doctype html>
  <html>
    <head>
      <link rel="alternate" type="application/json+oembed" href="/wp-json/oembed/1.0/embed" />
      <link rel="alternate" type="application/json" href="/wp-json/oembed/1.0/embed?format=json" />
      <link rel="alternate" type="application/feed+json" href="/feed.json" />
      <link rel="alternate" type="application/atom+xml" href="/atom.xml" />
      <link rel="alternate" type="application/rss+xml; charset=utf-8" href="https://blog.example.com/rss.xml" />
    </head>
    <body>Hello</body>
  </html>`;

  expect(discoverFeedLinks(html, "https://blog.example.com/")).toEqual([
    "https://blog.example.com/feed.json",
    "https://blog.example.com/atom.xml",
    "https://blog.example.com/rss.xml",
  ]);
});

test("classifies known aggregators, external-heavy link hubs, feeds, and direct publications", () => {
  expect(classifySource({ url: "https://news.ycombinator.com/" })).toBe("aggregator");
  expect(classifySource({ url: "https://lobste.rs/" })).toBe("aggregator");
  expect(classifySource({ url: "https://techmeme.com/" })).toBe("aggregator");

  const linkHubHtml = `<!doctype html><html><body><main>
    <a href="https://alpha.dev/posts/one">One</a>
    <a href="https://beta.io/blog/two">Two</a>
    <a href="https://gamma.org/articles/three">Three</a>
    <a href="https://delta.net/writing/four">Four</a>
    <a href="https://epsilon.com/2026/five">Five</a>
    <a href="/about">About</a>
  </main></body></html>`;
  expect(
    classifySource({ url: "https://customlinks.org/", html: linkHubHtml }),
  ).toBe("aggregator");

  const directBlogHtml = `<!doctype html><html><body><main>
    <a href="/2026/12/post-one">One</a>
    <a href="/2026/12/post-two">Two</a>
    <a href="/2026/11/post-three">Three</a>
    <a href="/2026/11/post-four">Four</a>
    <a href="/2026/10/post-five">Five</a>
    <a href="https://github.com/author/repo">Repo</a>
  </main></body></html>`;
  expect(
    classifySource({ url: "https://simonwillison.net/", html: directBlogHtml }),
  ).toBe("publication");

  expect(
    classifySource({
      url: "https://simonwillison.net/atom/everything/",
      content: `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Hi</title><link href="https://simonwillison.net/2026/hi/"/></entry></feed>`,
    }),
  ).toBe("feed");
});

test("pollSourceFeeds auto-discovers feeds, filters stale items (>14d), and tracks health updates", async () => {
  const responses: Record<string, Response> = {
    "https://simonwillison.net/": new Response(
      `<!doctype html><html><head>
        <link rel="alternate" type="application/atom+xml" href="/atom/everything/" />
      </head><body><main>
        <a href="/2026/Dec/10/a">A</a><a href="/2026/Dec/09/b">B</a>
      </main></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } },
    ),
    "https://simonwillison.net/atom/everything/": new Response(
      `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Recent SQLite Post</title>
          <link href="https://simonwillison.net/2026/Dec/11/sqlite/" rel="alternate" />
          <updated>2026-12-11T12:00:00Z</updated>
        </entry>
        <entry>
          <title>Old Post From October</title>
          <link href="https://simonwillison.net/2026/Oct/01/old/" rel="alternate" />
          <updated>2026-10-01T12:00:00Z</updated>
        </entry>
        <entry>
          <title>Undated Note</title>
          <link href="https://simonwillison.net/2026/Dec/note/" rel="alternate" />
        </entry>
      </feed>`,
      { status: 200, headers: { "content-type": "application/atom+xml" } },
    ),
    "https://direct.example.com/rss.xml": new Response(
      `<rss version="2.0"><channel><item>
        <title>Direct Feed Item</title>
        <link>https://direct.example.com/articles/one</link>
        <pubDate>Fri, 12 Dec 2026 08:00:00 GMT</pubDate>
      </item></channel></rss>`,
      { status: 200, headers: { "content-type": "application/rss+xml" } },
    ),
    "https://stripe.com/blog": new Response(
      `<!doctype html><html><head><title>Stripe Blog</title></head><body><main>
        <a href="/blog/api-versioning">API Versioning</a>
      </main></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } },
    ),
    "https://broken.example.com/": new Response("server error", { status: 503 }),
  };

  const result = await pollSourceFeeds({
    now: NOW,
    sources: [
      { url: "https://simonwillison.net/", host: "simonwillison.net" },
      { url: "https://direct.example.com/rss.xml", host: "direct.example.com" },
      { url: "https://stripe.com/blog", host: "stripe.com" },
      { url: "https://broken.example.com/", host: "broken.example.com" },
    ],
    fetcher: async (url) => {
      const match = responses[url];
      if (!match) {
        return new Response("not found", { status: 404 });
      }
      return match.clone();
    },
  });

  // Stale October item filtered out; recent + undated + direct feed kept
  expect(result.items.map((item) => item.url)).toEqual([
    "https://simonwillison.net/2026/Dec/11/sqlite/",
    "https://simonwillison.net/2026/Dec/note/",
    "https://direct.example.com/articles/one",
  ]);

  expect(result.sourceUpdates).toEqual([
    {
      url: "https://simonwillison.net/",
      kind: "publication",
      feedUrl: "https://simonwillison.net/atom/everything/",
      lastFetchedAt: NOW,
      itemCount: 2,
    },
    {
      url: "https://direct.example.com/rss.xml",
      kind: "feed",
      feedUrl: "https://direct.example.com/rss.xml",
      lastFetchedAt: NOW,
      itemCount: 1,
    },
    {
      url: "https://stripe.com/blog",
      kind: "publication",
      lastFetchedAt: NOW,
      itemCount: 0,
    },
    {
      url: "https://broken.example.com/",
      kind: "publication",
      lastFetchedAt: NOW,
      lastError: "HTTP 503",
      itemCount: 0,
    },
  ]);

  // Only feedless + failed sources need Exa livecrawl fallback
  expect(result.feedlessSources.map((source) => source.url)).toEqual([
    "https://stripe.com/blog",
    "https://broken.example.com/",
  ]);
});

test("fetchPublicArticle advertises RSS, Atom, JSON Feed, and XML MIME types in Accept header", () => {
  expect(PUBLIC_ARTICLE_ACCEPT_HEADER).toBe(
    "text/html,application/xhtml+xml,application/rss+xml,application/atom+xml,application/feed+json,application/xml;q=0.9,text/xml;q=0.9,application/pdf;q=0.9,*/*;q=0.8",
  );
});

test("cached feedUrl throwing falls back to homepage re-discovery and updates or clears dead feedUrl", async () => {
  const newFeed = `<rss version="2.0"><channel><item>
    <title>Moved Feed Post</title>
    <link>https://moved.example.com/posts/new-feed</link>
    <pubDate>Fri, 12 Dec 2026 08:00:00 GMT</pubDate>
  </item></channel></rss>`;

  const fetcher = async (url: string): Promise<Response> => {
    if (url === "https://moved.example.com/old-rss.xml") {
      // Simulates fetchPublicArticle rejecting on HTTP 404/410
      throw new Error("The publisher could not serve that article.");
    }
    if (url === "https://moved.example.com/") {
      return new Response(
        `<html><head><link rel="alternate" type="application/rss+xml" href="/new-rss.xml" /></head><body>Home</body></html>`,
        { status: 200 },
      );
    }
    if (url === "https://moved.example.com/new-rss.xml") {
      return new Response(newFeed, { status: 200 });
    }
    if (url === "https://deadfeed.example.com/gone.xml") {
      throw new Error("The publisher could not serve that article.");
    }
    if (url === "https://deadfeed.example.com/") {
      return new Response(
        `<html><head><link rel="alternate" type="application/rss+xml" href="/still-broken.xml" /></head><body>Home</body></html>`,
        { status: 200 },
      );
    }
    if (url === "https://deadfeed.example.com/still-broken.xml") {
      throw new Error("The publisher could not serve that article.");
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await pollSourceFeeds({
    now: NOW,
    sources: [
      {
        url: "https://moved.example.com/",
        host: "moved.example.com",
        kind: "publication",
        feedUrl: "https://moved.example.com/old-rss.xml",
      },
      {
        url: "https://deadfeed.example.com/",
        host: "deadfeed.example.com",
        kind: "publication",
        feedUrl: "https://deadfeed.example.com/gone.xml",
      },
    ],
    fetcher,
  });

  expect(result.items.map((item) => item.url)).toEqual([
    "https://moved.example.com/posts/new-feed",
  ]);
  expect(result.sourceUpdates).toEqual([
    {
      url: "https://moved.example.com/",
      kind: "publication",
      feedUrl: "https://moved.example.com/new-rss.xml",
      lastFetchedAt: NOW,
      itemCount: 1,
    },
    {
      url: "https://deadfeed.example.com/",
      kind: "publication",
      feedUrl: null,
      lastFetchedAt: NOW,
      itemCount: 0,
    },
  ]);
  expect(result.feedlessSources.map((s) => s.url)).toEqual([
    "https://deadfeed.example.com/",
  ]);
});

test("does not cache a broken discovered feed link when all discovered feeds fail", async () => {
  const fetcher = async (url: string): Promise<Response> => {
    if (url === "https://brokenfeed.example.com/") {
      return new Response(
        `<html><head>
          <link rel="alternate" type="application/rss+xml" href="/broken-1.xml" />
          <link rel="alternate" type="application/atom+xml" href="/broken-2.xml" />
        </head><body><main><a href="/posts/one">One</a></main></body></html>`,
        { status: 200 },
      );
    }
    if (url === "https://brokenfeed.example.com/broken-1.xml") {
      return new Response("<html>Not a feed</html>", { status: 200 });
    }
    throw new Error("The publisher could not serve that article.");
  };

  const result = await pollSourceFeeds({
    now: NOW,
    sources: [{ url: "https://brokenfeed.example.com/", host: "brokenfeed.example.com" }],
    fetcher,
  });

  expect(result.items).toEqual([]);
  expect(result.sourceUpdates).toEqual([
    {
      url: "https://brokenfeed.example.com/",
      kind: "publication",
      lastFetchedAt: NOW,
      itemCount: 0,
    },
  ]);
  expect("feedUrl" in result.sourceUpdates[0]!).toBe(false);
  expect(result.feedlessSources.map((s) => s.url)).toEqual([
    "https://brokenfeed.example.com/",
  ]);
});

test("keeps aggregator classification for known aggregator hosts even on direct RSS URLs", async () => {
  const hnRss = `<rss version="2.0"><channel><item>
    <title>Fast SQLite</title>
    <link>https://systems.dev/posts/fast-sqlite</link>
    <pubDate>Fri, 12 Dec 2026 08:00:00 GMT</pubDate>
  </item></channel></rss>`;

  expect(
    classifySource({ url: "https://news.ycombinator.com/rss", content: hnRss }),
  ).toBe("aggregator");

  const result = await pollSourceFeeds({
    now: NOW,
    sources: [{ url: "https://news.ycombinator.com/rss", host: "news.ycombinator.com" }],
    fetcher: async () => new Response(hnRss, { status: 200 }),
  });

  expect(result.sourceUpdates[0]).toEqual({
    url: "https://news.ycombinator.com/rss",
    kind: "aggregator",
    feedUrl: "https://news.ycombinator.com/rss",
    lastFetchedAt: NOW,
    itemCount: 1,
  });
});

test("handles malformed percent-encoding in untitled feed item URLs without throwing", () => {
  const rss = `<rss version="2.0"><channel><item>
    <link>https://example.com/posts/100%-fast-parser</link>
    <pubDate>Fri, 12 Dec 2026 08:00:00 GMT</pubDate>
  </item></channel></rss>`;

  const items = parseFeed(rss, "https://example.com/");
  expect(items).toHaveLength(1);
  expect(items[0]?.title).toBe("100% fast parser");
});

test("extractAggregatorHtmlItems extracts titled, dated external links from feedless aggregator HTML and ignores OPML/source chrome", async () => {
  const html = `<!doctype html><html><head>
    <link rel="alternate" type="application/rss+xml" title="OPML" href="https://engineeringblogs.xyz/engblogs.opml" />
  </head><body>
    <header><a href="https://engineeringblogs.xyz/engblogs.opml">OPML</a></header>
    <h2>Saturday, December 12, 2026</h2>
    <div class="entries">
      <div class="entry">
        <span class="source"><a href="https://aws.amazon.com/blogs/">AWS Blog</a></span>
        <span class="title"><a href="https://aws.amazon.com/blogs/ml/claude-opus-5-6">Introducing Claude Opus 5.6 on AWS</a></span>
      </div>
      <div class="entry">
        <span class="source"><a href="https://vercel.com/">Vercel</a></span>
        <span class="title"><a href="https://vercel.com/changelog/vercel-ci-grok-origin">Vercel CI now supports Grok Origin repositories</a></span>
      </div>
    </div>
    <h2>Friday, December 11, 2026</h2>
    <div class="entries">
      <div class="entry">
        <span class="source"><a href="https://engineering.fb.com/">Meta</a></span>
        <span class="title"><a href="https://engineering.fb.com/2026/12/11/post-quantum">Accelerating Meta's Migration to Post-Quantum Cryptography</a></span>
      </div>
    </div>
    <h2>Monday, November 2, 2026</h2>
    <div class="entries">
      <div class="entry">
        <span class="title"><a href="https://old.example.com/posts/stale">An Old Engineering Post From November</a></span>
      </div>
    </div>
  </body></html>`;

  expect(discoverFeedLinks(html, "https://engineeringblogs.xyz/")).toEqual([]);

  const rawItems = extractAggregatorHtmlItems(html, "https://engineeringblogs.xyz/");
  expect(rawItems.map((i) => ({ url: i.url, title: i.title }))).toEqual([
    {
      url: "https://aws.amazon.com/blogs/ml/claude-opus-5-6",
      title: "Introducing Claude Opus 5.6 on AWS",
    },
    {
      url: "https://vercel.com/changelog/vercel-ci-grok-origin",
      title: "Vercel CI now supports Grok Origin repositories",
    },
    {
      url: "https://engineering.fb.com/2026/12/11/post-quantum",
      title: "Accelerating Meta's Migration to Post-Quantum Cryptography",
    },
    {
      url: "https://old.example.com/posts/stale",
      title: "An Old Engineering Post From November",
    },
  ]);
  expect(rawItems[0]?.publishedAt).toBe(Date.UTC(2026, 11, 12, 12));
  expect(rawItems[2]?.publishedAt).toBe(Date.UTC(2026, 11, 11, 12));

  const polled = await pollSourceFeeds({
    now: NOW,
    sources: [{ url: "https://engineeringblogs.xyz/", host: "engineeringblogs.xyz" }],
    fetcher: async () => new Response(html, { status: 200 }),
  });

  // Stale November item filtered out; source is NOT feedless (no Exa livecrawl needed!)
  expect(polled.feedlessSources).toEqual([]);
  expect(polled.items).toHaveLength(3);
  expect(polled.sourceUpdates[0]).toEqual({
    url: "https://engineeringblogs.xyz/",
    kind: "aggregator",
    lastFetchedAt: NOW,
    itemCount: 3,
  });
});

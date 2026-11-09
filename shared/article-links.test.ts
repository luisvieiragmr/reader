import { expect, test } from "vitest";
import { collectArticleLinks, matchesTopics } from "./article-links";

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

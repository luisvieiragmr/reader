import { describe, expect, test } from "vitest";
import {
  buildBookmarkImportPlan,
  buildXAuthorizeUrl,
  extractBookmarkExternalUrls,
  formatTweetAsArticle,
  X_OAUTH_SCOPES,
} from "./x-bookmarks";
import { decryptXToken, encryptXToken } from "./x-crypto";

describe("X OAuth authorize URL", () => {
  test("includes PKCE S256 parameters and required bookmark scopes", () => {
    const raw = buildXAuthorizeUrl({
      clientId: "client-123",
      redirectUri: "https://queue.example.com/api/x/callback",
      state: "state-abc",
      codeChallenge: "challenge-xyz",
    });
    const url = new URL(raw);
    expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://queue.example.com/api/x/callback",
    );
    expect(url.searchParams.get("scope")).toBe(X_OAUTH_SCOPES.join(" "));
    expect(url.searchParams.get("state")).toBe("state-abc");
    expect(url.searchParams.get("code_challenge")).toBe("challenge-xyz");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });
});

describe("extractBookmarkExternalUrls", () => {
  test("extracts unwound external article links and skips X, media, and duplicates", () => {
    const urls = extractBookmarkExternalUrls({
      id: "1001",
      text: "Great read https://t.co/a https://t.co/b https://t.co/c",
      entities: {
        urls: [
          {
            url: "https://t.co/a",
            expanded_url: "https://buff.ly/short",
            unwound_url: "https://paulgraham.com/read.html#top",
          },
          {
            url: "https://t.co/b",
            expanded_url: "https://x.com/someone/status/999",
          },
          {
            url: "https://t.co/c",
            expanded_url: "https://cdn.example.com/photo.png",
          },
          {
            url: "https://t.co/d",
            expanded_url: "https://paulgraham.com/read.html",
          },
        ],
      },
    });
    expect(urls).toEqual(["https://paulgraham.com/read.html"]);
  });
});

describe("formatTweetAsArticle and buildBookmarkImportPlan", () => {
  test("formats a standalone note_tweet with expanded links and media", () => {
    const plan = buildBookmarkImportPlan(
      {
        id: "2002",
        text: "Truncated…",
        author_id: "u1",
        created_at: "2026-11-10T12:00:00.000Z",
        note_tweet: {
          text: "Why local-first sync engines feel instant\n\nHere is a full breakdown of how optimistic writes work. https://t.co/pic",
          entities: {
            urls: [
              {
                url: "https://t.co/pic",
                expanded_url: "https://x.com/alice/status/2002/photo/1",
              },
            ],
          },
        },
      },
      { id: "u1", username: "Alice", name: "Alice Dev" },
      [
        {
          media_key: "m1",
          type: "photo",
          url: "https://pbs.twimg.com/media/diagram.jpg",
          alt_text: "Sync diagram",
        },
      ],
    );

    expect(plan.externalUrls).toEqual([]);
    expect(plan.shouldAlwaysSavePost).toBe(true);
    expect(plan.postArticle.url).toBe("https://x.com/alice/status/2002");
    expect(plan.postArticle.title).toBe(
      "Why local-first sync engines feel instant",
    );
    expect(plan.postArticle.author).toBe("Alice Dev (@Alice)");
    expect(plan.postArticle.source).toBe("x.com");
    expect(plan.postArticle.imageUrl).toBe(
      "https://pbs.twimg.com/media/diagram.jpg",
    );
    expect(plan.postArticle.bodyHtml).toContain(
      "![Sync diagram](https://pbs.twimg.com/media/diagram.jpg)",
    );
    expect(plan.postArticle.bodyHtml).not.toContain("https://t.co/pic");
  });

  test("prefers X Article title and plain_text when present", () => {
    const article = formatTweetAsArticle(
      {
        id: "3003",
        text: "https://t.co/article",
        article: {
          title: "Deep Dive Into Distributed Queues",
          plain_text: "Queues decouple producers from consumers across regions.",
        },
      },
      { id: "u2", username: "bob" },
    );

    expect(article.title).toBe("Deep Dive Into Distributed Queues");
    expect(article.bodyHtml).toBe(
      "Queues decouple producers from consumers across regions.",
    );
    expect(article.author).toBe("@bob");
  });

  test("does not force saving a short link-only tweet when external URL is present", () => {
    const plan = buildBookmarkImportPlan(
      {
        id: "4004",
        text: "Worth reading: https://t.co/ext",
        entities: {
          urls: [
            {
              url: "https://t.co/ext",
              expanded_url: "https://example.org/essay",
            },
          ],
        },
      },
      { id: "u3", username: "carol" },
    );
    expect(plan.externalUrls).toEqual(["https://example.org/essay"]);
    expect(plan.shouldAlwaysSavePost).toBe(false);
  });
});

describe("X token encryption", () => {
  const secret = "0123456789abcdef0123456789abcdef";

  test("round-trips encrypted tokens with unique IVs", () => {
    const a = encryptXToken("access-token-1", secret);
    const b = encryptXToken("access-token-1", secret);
    expect(a).not.toBe(b);
    expect(decryptXToken(a, secret)).toBe("access-token-1");
    expect(decryptXToken(b, secret)).toBe("access-token-1");
  });

  test("rejects tampered ciphertext, wrong keys, and short secrets", () => {
    const enc = encryptXToken("secret-refresh-token", secret);
    const tampered = `${enc.slice(0, -2)}aa`;
    expect(() => decryptXToken(tampered, secret)).toThrow();
    expect(() =>
      decryptXToken(enc, "ffffffffffffffffffffffffffffffff"),
    ).toThrow();
    expect(() => encryptXToken("tok", "too-short")).toThrow();
  });
});

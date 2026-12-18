import { canonicalXArticleUrl, isXUrl } from "./x-article-url";

export const X_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
export const X_TOKEN_URL = "https://api.x.com/2/oauth2/token";
export const X_REVOKE_URL = "https://api.x.com/2/oauth2/revoke";
export const X_API_BASE_URL = "https://api.x.com/2";

export const X_OAUTH_SCOPES = [
  "bookmark.read",
  "tweet.read",
  "users.read",
  "offline.access",
] as const;

export const X_SYNC_INTERVAL_MS = 4 * 60 * 60 * 1000;
export const X_SYNC_RETRY_MS = 30 * 60 * 1000;
export const X_SYNC_LOCK_TIMEOUT_MS = 10 * 60 * 1000;
export const X_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

export const X_INITIAL_SYNC_LIMIT = 20;
export const X_INCREMENTAL_SYNC_LIMIT = 60;
export const X_INCREMENTAL_PROBE_SIZE = 1;
export const X_INCREMENTAL_PAGE_SIZE = 3;
export const X_MAX_EXTERNAL_URLS_PER_TWEET = 3;

const NON_ARTICLE_EXT_RE =
  /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|ico|mp4|mov|webm|m4v|mp3|wav|ogg|m4a|zip|tar|gz|dmg|exe)(?:$|\?)/i;

const X_SHORTLINK_HOST_RE = /^(?:t\.co|pic\.(?:x|twitter)\.com)$/i;

export type XUrlEntity = {
  start?: number;
  end?: number;
  url?: string;
  expanded_url?: string;
  unwound_url?: string;
  display_url?: string;
  title?: string;
  description?: string;
};

export type XTweet = {
  id: string;
  text: string;
  author_id?: string;
  created_at?: string;
  entities?: {
    urls?: XUrlEntity[];
  };
  note_tweet?: {
    text?: string;
    entities?: {
      urls?: XUrlEntity[];
    };
  };
  article?: {
    title?: string;
    plain_text?: string;
    preview_text?: string;
    cover_media?: string;
  };
  attachments?: {
    media_keys?: string[];
  };
};

export type XUser = {
  id: string;
  name?: string;
  username: string;
};

export type XMedia = {
  media_key: string;
  type: string;
  url?: string;
  preview_image_url?: string;
  alt_text?: string;
};

export type XBookmarksPage = {
  data?: XTweet[];
  includes?: {
    users?: XUser[];
    media?: XMedia[];
  };
  meta?: {
    result_count?: number;
    next_token?: string;
  };
};

export type XTokenResponse = {
  token_type: string;
  expires_in: number;
  access_token: string;
  scope?: string;
  refresh_token?: string;
};

export type XArticlePayload = {
  url: string;
  title: string;
  author?: string;
  source?: string;
  publishedAt?: number;
  excerpt?: string;
  imageUrl?: string;
  bodyHtml: string;
  wordCount: number;
};

export type BookmarkImportPlan = {
  tweetId: string;
  externalUrls: string[];
  shouldAlwaysSavePost: boolean;
  postArticle: XArticlePayload;
};

export function buildXAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(X_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", X_OAUTH_SCOPES.join(" "));
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function collectUrlEntities(tweet: XTweet): XUrlEntity[] {
  const noteUrls = tweet.note_tweet?.entities?.urls ?? [];
  const baseUrls = tweet.entities?.urls ?? [];
  return [...noteUrls, ...baseUrls];
}

function cleanExternalUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (isXUrl(parsed) || X_SHORTLINK_HOST_RE.test(parsed.hostname)) {
    return null;
  }
  if (NON_ARTICLE_EXT_RE.test(parsed.pathname)) {
    return null;
  }
  parsed.hash = "";
  return parsed.toString();
}

/**
 * Extracts deduplicated external web article URLs linked from a bookmarked post.
 * Ignores X/Twitter internal links, shortlinks that didn't expand, and media files.
 */
export function extractBookmarkExternalUrls(tweet: XTweet): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const entity of collectUrlEntities(tweet)) {
    const candidate = cleanExternalUrl(entity.unwound_url ?? entity.expanded_url);
    if (!candidate || seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    urls.push(candidate);
    if (urls.length >= X_MAX_EXTERNAL_URLS_PER_TWEET) {
      break;
    }
  }
  return urls;
}

function isMediaOrSelfXUrl(raw: string | undefined, tweetId: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (X_SHORTLINK_HOST_RE.test(parsed.hostname)) {
      return /^pic\./i.test(parsed.hostname);
    }
    if (!isXUrl(parsed)) return false;
    return (
      parsed.pathname.includes(`/status/${tweetId}/photo/`) ||
      parsed.pathname.includes(`/status/${tweetId}/video/`)
    );
  } catch {
    return false;
  }
}

function expandTweetBodyMarkdown(
  rawText: string,
  tweet: XTweet,
  mediaList: XMedia[],
): { bodyMarkdown: string; imageUrl?: string } {
  let body = rawText.trim();

  // Replace t.co URLs with readable markdown links (or remove trailing media-only t.co links).
  const seenShortUrls = new Set<string>();
  for (const entity of collectUrlEntities(tweet)) {
    const shortUrl = entity.url?.trim();
    if (!shortUrl || seenShortUrls.has(shortUrl)) {
      continue;
    }
    seenShortUrls.add(shortUrl);
    const target = entity.unwound_url ?? entity.expanded_url;
    if (isMediaOrSelfXUrl(target, tweet.id)) {
      body = body.split(shortUrl).join("");
      continue;
    }
    if (target && /^https?:\/\//i.test(target)) {
      const label = (entity.title || entity.display_url || target)
        .replace(/[[\]]/g, "")
        .trim();
      body = body.split(shortUrl).join(`[${label}](${target})`);
    }
  }

  body = body
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  let coverImage: string | undefined;
  const imageLines: string[] = [];
  for (const media of mediaList) {
    const src = media.url ?? media.preview_image_url;
    if (!src || !/^https?:\/\//i.test(src)) {
      continue;
    }
    if (!coverImage) {
      coverImage = src;
    }
    const alt = (media.alt_text ?? "").replace(/[[\]\r\n]/g, " ").trim();
    imageLines.push(`![${alt}](${src})`);
  }

  if (imageLines.length > 0) {
    body = body ? `${body}\n\n${imageLines.join("\n\n")}` : imageLines.join("\n\n");
  }

  return {
    bodyMarkdown: body,
    ...(coverImage ? { imageUrl: coverImage } : {}),
  };
}

function stripUrlsForTitle(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function deriveTweetTitle(
  tweet: XTweet,
  rawText: string,
  author?: XUser,
): string {
  const articleTitle = tweet.article?.title?.trim();
  if (articleTitle) {
    return articleTitle.slice(0, 200);
  }

  const firstLine = rawText
    .split(/\r?\n/)
    .map((line) => stripUrlsForTitle(line))
    .find((line) => line.length > 0);

  if (firstLine) {
    if (firstLine.length <= 110) {
      return firstLine;
    }
    const sentenceEnd = firstLine.slice(0, 115).search(/[.!?](?:\s|$)/);
    if (sentenceEnd >= 25) {
      return firstLine.slice(0, sentenceEnd + 1).trim();
    }
    const cut = firstLine.slice(0, 108);
    const lastSpace = cut.lastIndexOf(" ");
    return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }

  if (author?.username) {
    return `Post by @${author.username}`;
  }
  return `X Post ${tweet.id}`;
}

function countMarkdownWords(markdown: string): number {
  const plain = markdown
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return 0;
  return plain.split(" ").length;
}

export function tweetCanonicalUrl(tweet: XTweet, author?: XUser): string {
  const handle = author?.username?.trim();
  if (handle) {
    return (
      canonicalXArticleUrl(`https://x.com/${handle}/status/${tweet.id}`) ??
      `https://x.com/${handle.toLowerCase()}/status/${tweet.id}`
    );
  }
  return `https://x.com/i/web/status/${tweet.id}`;
}

export function formatTweetAsArticle(
  tweet: XTweet,
  author?: XUser,
  mediaList: XMedia[] = [],
): XArticlePayload {
  const articleBody = tweet.article?.plain_text?.trim();
  const noteBody = tweet.note_tweet?.text?.trim();
  const rawText = articleBody || noteBody || tweet.text || "";

  const { bodyMarkdown, imageUrl } = expandTweetBodyMarkdown(
    rawText,
    tweet,
    mediaList,
  );
  const title = deriveTweetTitle(tweet, rawText, author);
  const url = tweetCanonicalUrl(tweet, author);

  const plainExcerpt = stripUrlsForTitle(bodyMarkdown).slice(0, 280).trim();
  const parsedDate = tweet.created_at ? Date.parse(tweet.created_at) : undefined;
  const publishedAt =
    parsedDate !== undefined && !Number.isNaN(parsedDate)
      ? parsedDate
      : undefined;

  const authorLabel = author
    ? author.name && author.name.trim() !== author.username
      ? `${author.name.trim()} (@${author.username})`
      : `@${author.username}`
    : undefined;

  const finalBody = bodyMarkdown || `[View post on X](${url})`;

  return {
    url,
    title,
    ...(authorLabel ? { author: authorLabel } : {}),
    source: "x.com",
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    ...(plainExcerpt ? { excerpt: plainExcerpt } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    bodyHtml: finalBody,
    wordCount: Math.max(1, countMarkdownWords(finalBody)),
  };
}

/**
 * Decides how to import a single X bookmark:
 * - Extract linked external article URLs when present.
 * - Save standalone / long-form posts (or X Articles) directly.
 * - Also save the post directly if it has substantial commentary alongside a link.
 */
export function buildBookmarkImportPlan(
  tweet: XTweet,
  author?: XUser,
  mediaList: XMedia[] = [],
): BookmarkImportPlan {
  const externalUrls = extractBookmarkExternalUrls(tweet);
  const postArticle = formatTweetAsArticle(tweet, author, mediaList);
  const hasLongFormContent =
    Boolean(tweet.article?.plain_text?.trim()) ||
    Boolean(tweet.note_tweet?.text?.trim()) ||
    stripUrlsForTitle(tweet.text ?? "").length > 280;

  return {
    tweetId: tweet.id,
    externalUrls,
    shouldAlwaysSavePost: externalUrls.length === 0 || hasLongFormContent,
    postArticle,
  };
}

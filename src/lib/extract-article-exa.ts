import Exa from "exa-js";
import type { ExtractedArticle } from "./extract-article";
import { publicArticleUrl } from "./fetch-public-article";

const MAX_BODY_CHARS = 700_000;
const MIN_CONTENT_CHARS = 80;
const MAX_EXA_BATCH = 20;

export type ExaContentsResultItem = {
  id?: string;
  url?: string;
  title?: string | null;
  author?: string | null;
  publishedDate?: string | null;
  image?: string | null;
  text?: string | null;
};

export type ExaContentsStatusItem = {
  id?: string;
  status?: string;
};

export type ExaContentsResponse = {
  results?: ExaContentsResultItem[];
  statuses?: ExaContentsStatusItem[];
};

function sourceFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

function countWords(markdown: string): number {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain ? plain.split(" ").length : 0;
}

function plainTextExcerpt(markdown: string): string | undefined {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return undefined;
  return plain.length <= 280 ? plain : `${plain.slice(0, 277).trim()}…`;
}

function isGenericSiteTitle(title: string, host: string): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  if (!normalizedTitle) return true;
  const hostLower = host.toLowerCase();
  if (normalizedTitle === hostLower) return true;
  const hostParts = hostLower.split(".");
  // e.g. "Medium" for copyconstruct.medium.com or medium.com
  const rootLabel =
    hostParts.length >= 2 ? hostParts[hostParts.length - 2] : hostParts[0];
  return normalizedTitle === rootLabel;
}

function firstMarkdownHeading(markdown: string): string | null {
  const match = markdown.match(/^#{1,2}\s+([^\r\n]+)$/m);
  if (!match) return null;
  const heading = match[1]
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .trim();
  return heading.length >= 4 && heading.length <= 240 ? heading : null;
}

function normalizeExaMarkdown(raw: string, title: string): string {
  let body = raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Exa often prefixes the body with the bare title and/or a duplicate `# Title` heading.
  const lines = body.split("\n");
  const normalizedTitle = title.trim().toLowerCase();
  let start = 0;
  let stripped = 0;
  while (start < lines.length && stripped < 2) {
    const line = lines[start].trim();
    if (!line) {
      start += 1;
      continue;
    }
    const cleaned = line.replace(/^#{1,2}\s+/, "").trim().toLowerCase();
    if (cleaned === normalizedTitle) {
      start += 1;
      stripped += 1;
      continue;
    }
    break;
  }
  body = lines.slice(start).join("\n").trim();

  if (body.length > MAX_BODY_CHARS) {
    return `${body.slice(0, MAX_BODY_CHARS)}\n\n…`;
  }
  return body;
}

export function formatExaContentsItem(
  item: ExaContentsResultItem,
  requestedUrl: string,
): ExtractedArticle | null {
  const rawText = item.text?.trim();
  if (!rawText) return null;

  const finalUrl = item.url?.trim() || requestedUrl;
  const source = sourceFromUrl(finalUrl);
  const rawTitle = item.title?.trim() ?? "";
  const headingTitle = firstMarkdownHeading(rawText);
  const title =
    rawTitle && !isGenericSiteTitle(rawTitle, source)
      ? rawTitle
      : headingTitle || rawTitle || source;

  const bodyHtml = normalizeExaMarkdown(rawText, title);
  const alphaNumCount = bodyHtml.replace(/[^\p{L}\p{N}]/gu, "").length;
  if (!bodyHtml || alphaNumCount < MIN_CONTENT_CHARS) {
    return null;
  }

  const parsedDate = item.publishedDate
    ? Date.parse(item.publishedDate)
    : undefined;
  const publishedAt =
    parsedDate !== undefined && !Number.isNaN(parsedDate)
      ? parsedDate
      : undefined;

  const author = item.author?.trim() || undefined;
  const imageUrl =
    item.image?.trim() && /^https?:\/\//i.test(item.image.trim())
      ? item.image.trim()
      : undefined;

  return {
    url: finalUrl,
    title,
    ...(author ? { author } : {}),
    source,
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    excerpt: plainTextExcerpt(bodyHtml),
    ...(imageUrl ? { imageUrl } : {}),
    bodyHtml,
    wordCount: Math.max(1, countWords(bodyHtml)),
  };
}

export function mapExaContentsResponse(
  response: ExaContentsResponse,
  requestedUrls: string[],
): Map<string, ExtractedArticle> {
  const failedIds = new Set<string>();
  for (const entry of response.statuses ?? []) {
    if (entry.id && entry.status && entry.status !== "success") {
      failedIds.add(entry.id);
    }
  }

  const byUrl = new Map<string, ExtractedArticle>();
  const results = response.results ?? [];

  for (let i = 0; i < results.length; i += 1) {
    const item = results[i];
    const key = item.id || item.url || requestedUrls[i];
    if (!key || failedIds.has(key)) {
      continue;
    }
    const formatted = formatExaContentsItem(item, key);
    if (!formatted) continue;
    byUrl.set(key, formatted);
    if (item.url && item.url !== key) {
      byUrl.set(item.url, formatted);
    }
  }

  return byUrl;
}

export async function extractArticlesViaExa(
  urls: string[],
  apiKey: string,
): Promise<Map<string, ExtractedArticle>> {
  const validUrls: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    try {
      const validated = publicArticleUrl(raw).href;
      if (!seen.has(validated)) {
        seen.add(validated);
        validUrls.push(validated);
      }
    } catch {
      // Skip invalid or non-public URLs.
    }
  }

  const output = new Map<string, ExtractedArticle>();
  if (validUrls.length === 0 || !apiKey.trim()) {
    return output;
  }

  const exa = new Exa(apiKey);
  for (let offset = 0; offset < validUrls.length; offset += MAX_EXA_BATCH) {
    const batch = validUrls.slice(offset, offset + MAX_EXA_BATCH);
    try {
      const response = (await exa.getContents(batch, {
        text: true,
      })) as ExaContentsResponse;
      const mapped = mapExaContentsResponse(response, batch);
      for (const [key, value] of mapped.entries()) {
        output.set(key, value);
      }
    } catch (error) {
      console.warn(
        "Exa contents fallback failed",
        error instanceof Error ? error.message : "unknown error",
      );
    }
  }

  return output;
}

export async function extractArticleViaExa(
  rawUrl: string,
  apiKey: string,
): Promise<ExtractedArticle | null> {
  let normalized: string;
  try {
    normalized = publicArticleUrl(rawUrl).href;
  } catch {
    return null;
  }
  const results = await extractArticlesViaExa([normalized], apiKey);
  return results.get(normalized) ?? results.values().next().value ?? null;
}

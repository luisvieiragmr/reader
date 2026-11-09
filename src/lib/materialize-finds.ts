import { extractArticle, type ExtractedArticle } from "./extract-article";
import { normalizeSourceUrl } from "../../shared/settings";

export function uniqueFindUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const url of urls) {
    const normalized = normalizeSourceUrl(url);
    if (!normalized.ok || seen.has(normalized.source.url)) {
      continue;
    }
    seen.add(normalized.source.url);
    unique.push(normalized.source.url);
  }
  return unique;
}

export function toConvexArticle(article: ExtractedArticle) {
  return {
    url: article.url,
    title: article.title,
    bodyHtml: article.bodyHtml,
    wordCount: article.wordCount,
    ...(article.author ? { author: article.author } : {}),
    ...(article.source ? { source: article.source } : {}),
    ...(article.excerpt ? { excerpt: article.excerpt } : {}),
    ...(article.imageUrl ? { imageUrl: article.imageUrl } : {}),
    ...(article.publishedAt !== undefined
      ? { publishedAt: article.publishedAt }
      : {}),
  };
}

export async function materializeFinds(
  urls: string[],
  save: (
    article: ReturnType<typeof toConvexArticle>,
  ) => Promise<{ added: boolean }>,
): Promise<number> {
  const queue = uniqueFindUrls(urls);
  let added = 0;
  const workers = Math.min(4, queue.length);

  async function worker() {
    for (;;) {
      const url = queue.shift();
      if (!url) {
        return;
      }
      try {
        const extracted = await extractArticle(url);
        const result = await save(toConvexArticle(extracted));
        if (result.added) {
          added += 1;
        }
      } catch (error) {
        console.error(
          "Could not extract find",
          error instanceof Error ? error.message : "unknown error",
        );
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()));
  return added;
}

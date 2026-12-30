import type { RelatedDocument, SearchCollection } from "@/lib/reader-api";

export type RelatedArticleItem = RelatedDocument & {
  href: string;
};

export function relatedDocumentHref(item: RelatedDocument): string | null {
  if (item.articleId) {
    return `/read/${item.articleId}`;
  }
  if (typeof item.magazineIssueNumber === "number") {
    const slug = item.magazinePieceSlug ? `#${item.magazinePieceSlug}` : "";
    return `/magazine/${item.magazineIssueNumber}${slug}`;
  }
  return null;
}

export function relatedCollectionLabel(collection: SearchCollection): string {
  switch (collection) {
    case "saved":
      return "Saved";
    case "bookmark":
      return "X Bookmark";
    case "brief":
      return "Brief";
    case "magazine":
      return "Magazine";
    case "highlight":
      return "Highlight";
  }
}

export function filterRelatedDocuments(
  items: readonly RelatedDocument[],
  options?: {
    excludeArticleIds?: Iterable<string>;
    limit?: number;
  },
): RelatedArticleItem[] {
  const excludedIds = new Set(options?.excludeArticleIds ?? []);
  const limit = Math.max(0, options?.limit ?? 5);
  const seenKeys = new Set<string>();
  const seenHrefs = new Set<string>();
  const result: RelatedArticleItem[] = [];

  for (const item of items) {
    if (result.length >= limit) {
      break;
    }
    if (item.articleId && excludedIds.has(item.articleId)) {
      continue;
    }
    const href = relatedDocumentHref(item);
    if (!href) {
      continue;
    }
    if (seenKeys.has(item.sourceKey) || seenHrefs.has(href)) {
      continue;
    }
    seenKeys.add(item.sourceKey);
    seenHrefs.add(href);
    result.push({ ...item, href });
  }

  return result;
}

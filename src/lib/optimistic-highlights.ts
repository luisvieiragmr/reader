import type { ArticleHighlight } from "./reader-api";

// Mirror the per-article duplicate key in Convex. A pending color replaces
// the visible color only, so failure can reveal the previous saved value.
export function mergeHighlights(
  saved: readonly ArticleHighlight[],
  additions: readonly ArticleHighlight[],
): ArticleHighlight[] {
  return additions.reduce<ArticleHighlight[]>(
    (items, next) => [
      ...items.filter(
        (item) =>
          item._id !== next._id &&
          (item.startOffset !== next.startOffset ||
            item.endOffset !== next.endOffset ||
            item.quote !== next.quote),
      ),
      next,
    ],
    [...saved],
  );
}

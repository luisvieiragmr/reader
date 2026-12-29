import type { HighlightColor } from "@/lib/reader-api";

const SHOW_TEXT = 4;
const CONTEXT_RADIUS = 48;
const MAX_QUOTE_LENGTH = 4000;
const SKIPPED_PARENTS = new Set(["SCRIPT", "STYLE", "NOSCRIPT"]);

export type SelectionAnchor = {
  quote: string;
  prefix: string;
  suffix: string;
  startOffset: number;
  endOffset: number;
};

export type HighlightAnchorLike = {
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
};

export type HighlightRenderInput = HighlightAnchorLike & {
  _id: string;
  color?: HighlightColor;
  updatedAt?: number;
};

export type HighlightSegment = {
  id: string;
  color: HighlightColor;
  start: number;
  end: number;
};

type TextNodeSpan = {
  node: Text;
  start: number;
  end: number;
};

function isSkippedTextNode(node: Text): boolean {
  let parent = node.parentElement;
  while (parent) {
    if (
      SKIPPED_PARENTS.has(parent.tagName) ||
      parent.hasAttribute("data-highlight-ignore")
    ) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

export function collectTextNodes(root: Element): {
  nodes: TextNodeSpan[];
  fullText: string;
} {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, SHOW_TEXT);
  const nodes: TextNodeSpan[] = [];
  let fullText = "";
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const value = textNode.nodeValue ?? "";
    if (value.length > 0 && !isSkippedTextNode(textNode)) {
      const start = fullText.length;
      fullText += value;
      nodes.push({ node: textNode, start, end: fullText.length });
    }
    current = walker.nextNode();
  }
  return { nodes, fullText };
}

function isDescendantOrSelf(root: Node, target: Node): boolean {
  let current: Node | null = target;
  while (current) {
    if (current === root) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
}

function compareNodeOrder(a: Node, b: Node): number {
  if (a === b) {
    return 0;
  }
  const mask = a.compareDocumentPosition(b);
  // DOCUMENT_POSITION_FOLLOWING (4) or DOCUMENT_POSITION_CONTAINED_BY (16)
  if (mask & 4 || mask & 16) {
    return -1;
  }
  return 1;
}

function offsetAtBoundary(
  nodes: TextNodeSpan[],
  fullTextLength: number,
  container: Node,
  offset: number,
): number {
  // TEXT_NODE === 3
  if (container.nodeType === 3) {
    const found = nodes.find((span) => span.node === container);
    if (found) {
      const len = found.end - found.start;
      return found.start + Math.max(0, Math.min(offset, len));
    }
  }

  const children = container.childNodes;
  if (offset < children.length) {
    const refChild = children[offset];
    if (refChild) {
      for (const span of nodes) {
        if (
          isDescendantOrSelf(refChild, span.node) ||
          compareNodeOrder(refChild, span.node) < 0
        ) {
          return span.start;
        }
      }
      return fullTextLength;
    }
  }

  // Offset is at or after the last child of `container`.
  let lastInsideEnd = -1;
  for (const span of nodes) {
    if (isDescendantOrSelf(container, span.node)) {
      lastInsideEnd = span.end;
    } else if (lastInsideEnd !== -1) {
      return lastInsideEnd;
    } else if (compareNodeOrder(container, span.node) < 0) {
      return span.start;
    }
  }
  return lastInsideEnd !== -1 ? lastInsideEnd : fullTextLength;
}

export function extractSelectionAnchor(
  root: Element,
  range: Range,
): SelectionAnchor | null {
  if (range.collapsed) {
    return null;
  }
  if (
    !isDescendantOrSelf(root, range.startContainer) ||
    !isDescendantOrSelf(root, range.endContainer)
  ) {
    return null;
  }

  const { nodes, fullText } = collectTextNodes(root);
  if (nodes.length === 0) {
    return null;
  }

  const rawStart = offsetAtBoundary(
    nodes,
    fullText.length,
    range.startContainer,
    range.startOffset,
  );
  const rawEnd = offsetAtBoundary(
    nodes,
    fullText.length,
    range.endContainer,
    range.endOffset,
  );

  if (rawEnd <= rawStart) {
    return null;
  }

  const startOffset = rawStart;
  const endOffset = rawEnd;
  const quote = fullText.slice(startOffset, endOffset);
  if (!quote.trim() || quote.length > MAX_QUOTE_LENGTH) {
    return null;
  }

  const prefix = fullText.slice(
    Math.max(0, startOffset - CONTEXT_RADIUS),
    startOffset,
  );
  const suffix = fullText.slice(
    endOffset,
    Math.min(fullText.length, endOffset + CONTEXT_RADIUS),
  );

  return {
    quote,
    prefix,
    suffix,
    startOffset,
    endOffset,
  };
}

function commonSuffixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let count = 0;
  while (count < max && a[a.length - 1 - count] === b[b.length - 1 - count]) {
    count += 1;
  }
  return count;
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let count = 0;
  while (count < max && a[count] === b[count]) {
    count += 1;
  }
  return count;
}

export function resolveHighlightRange(
  fullText: string,
  anchor: HighlightAnchorLike,
): { start: number; end: number } | null {
  if (!anchor.quote) {
    return null;
  }

  if (
    anchor.startOffset >= 0 &&
    anchor.endOffset <= fullText.length &&
    anchor.endOffset > anchor.startOffset &&
    fullText.slice(anchor.startOffset, anchor.endOffset) === anchor.quote
  ) {
    return { start: anchor.startOffset, end: anchor.endOffset };
  }

  // Exact substring search with prefix/suffix context disambiguation.
  const candidates: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor <= fullText.length) {
    const idx = fullText.indexOf(anchor.quote, cursor);
    if (idx === -1) {
      break;
    }
    candidates.push({ start: idx, end: idx + anchor.quote.length });
    cursor = idx + 1;
  }

  // Fallback: match with flexible whitespace runs if formatting shifted
  // (including zero-width breaks where sentence boundaries became new paragraphs).
  if (candidates.length === 0) {
    const tokens = anchor.quote.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      let pattern = "";
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i]!;
        const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (i > 0) {
          const prev = tokens[i - 1]!;
          pattern += /[.!?]["'”’)\]]*$/.test(prev) ? "\\s*" : "\\s+";
        }
        pattern += escaped;
      }
      const regex = new RegExp(pattern, "g");
      let match = regex.exec(fullText);
      while (match) {
        candidates.push({
          start: match.index,
          end: match.index + match[0].length,
        });
        if (match.index === regex.lastIndex) {
          regex.lastIndex += 1;
        }
        match = regex.exec(fullText);
      }
    }
  }

  if (candidates.length === 0) {
    return null;
  }
  if (candidates.length === 1) {
    return candidates[0] ?? null;
  }

  let best = candidates[0]!;
  let bestScore = -Infinity;
  let bestDistance = Infinity;

  for (const candidate of candidates) {
    let score = 0;
    if (anchor.prefix) {
      const before = fullText.slice(
        Math.max(0, candidate.start - anchor.prefix.length),
        candidate.start,
      );
      score += commonSuffixLength(before, anchor.prefix) * 2;
    }
    if (anchor.suffix) {
      const after = fullText.slice(
        candidate.end,
        Math.min(fullText.length, candidate.end + anchor.suffix.length),
      );
      score += commonPrefixLength(after, anchor.suffix) * 2;
    }
    const distance = Math.abs(candidate.start - anchor.startOffset);
    if (score > bestScore || (score === bestScore && distance < bestDistance)) {
      best = candidate;
      bestScore = score;
      bestDistance = distance;
    }
  }

  return best;
}

/**
 * Turns potentially overlapping highlights into sorted, strictly disjoint
 * character intervals so DOM wrapping never double-wraps a text node.
 * On overlap, the more recently updated (or shorter) highlight wins.
 */
export function buildDisjointSegments(
  items: Array<{
    id: string;
    color: HighlightColor;
    start: number;
    end: number;
    priority: number;
  }>,
): HighlightSegment[] {
  if (items.length === 0) {
    return [];
  }

  const boundarySet = new Set<number>();
  for (const item of items) {
    if (item.end > item.start) {
      boundarySet.add(item.start);
      boundarySet.add(item.end);
    }
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const rawSegments: HighlightSegment[] = [];

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i]!;
    const end = boundaries[i + 1]!;
    if (end <= start) {
      continue;
    }

    let winner: (typeof items)[number] | null = null;
    for (const item of items) {
      if (item.start <= start && item.end >= end) {
        if (
          !winner ||
          item.priority > winner.priority ||
          (item.priority === winner.priority &&
            item.end - item.start < winner.end - winner.start)
        ) {
          winner = item;
        }
      }
    }

    if (winner) {
      const prev = rawSegments[rawSegments.length - 1];
      if (
        prev &&
        prev.end === start &&
        prev.id === winner.id &&
        prev.color === winner.color
      ) {
        prev.end = end;
      } else {
        rawSegments.push({
          id: winner.id,
          color: winner.color,
          start,
          end,
        });
      }
    }
  }

  return rawSegments;
}

export function unwrapHighlights(root: Element): void {
  const marks = Array.from(root.querySelectorAll("mark[data-highlight-id]"));
  if (marks.length === 0) {
    return;
  }

  const touchedParents = new Set<Node>();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) {
      continue;
    }
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    touchedParents.add(parent);
  }

  for (const parent of touchedParents) {
    if (typeof (parent as Element).normalize === "function") {
      (parent as Element).normalize();
    }
  }
}

// A save can settle while the reader is already selecting another passage.
// Unwrapping and normalizing marks invalidates live Range endpoints.
export function refreshArticleHighlights(
  root: Element,
  highlights: readonly HighlightRenderInput[],
) {
  const selection = root.ownerDocument.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const anchor = range && extractSelectionAnchor(root, range);
  const backward = range && selection?.anchorNode === range.endContainer &&
    selection.anchorOffset === range.endOffset;

  applyHighlights(root, highlights);
  if (!selection || !anchor) return;
  const current = selection.rangeCount
    ? extractSelectionAnchor(root, selection.getRangeAt(0))
    : null;
  if (current?.startOffset === anchor.startOffset && current.endOffset === anchor.endOffset) {
    return;
  }

  const { nodes } = collectTextNodes(root);
  const first = nodes.find((span) => span.end > anchor.startOffset);
  const last = nodes.find((span) => span.end >= anchor.endOffset);
  if (!first || !last) return;
  const start = anchor.startOffset - first.start;
  const end = anchor.endOffset - last.start;
  if (backward) {
    selection.setBaseAndExtent(last.node, end, first.node, start);
  } else {
    selection.setBaseAndExtent(first.node, start, last.node, end);
  }
}

export function applyHighlights(
  root: Element,
  highlights: readonly HighlightRenderInput[],
): void {
  unwrapHighlights(root);
  if (highlights.length === 0) {
    return;
  }

  const { nodes, fullText } = collectTextNodes(root);
  if (nodes.length === 0) {
    return;
  }

  const resolved: Array<{
    id: string;
    color: HighlightColor;
    start: number;
    end: number;
    priority: number;
  }> = [];

  for (let i = 0; i < highlights.length; i += 1) {
    const item = highlights[i]!;
    const range = resolveHighlightRange(fullText, item);
    if (!range) {
      continue;
    }
    resolved.push({
      id: item._id,
      color: item.color ?? "yellow",
      start: range.start,
      end: range.end,
      priority: item.updatedAt ?? i,
    });
  }

  const segments = buildDisjointSegments(resolved);
  if (segments.length === 0) {
    return;
  }

  const doc = root.ownerDocument;
  for (const span of nodes) {
    const slices: Array<{
      localStart: number;
      localEnd: number;
      id: string;
      color: HighlightColor;
    }> = [];

    for (const seg of segments) {
      if (seg.end <= span.start) {
        continue;
      }
      if (seg.start >= span.end) {
        break;
      }
      const localStart = Math.max(0, seg.start - span.start);
      const localEnd = Math.min(span.end - span.start, seg.end - span.start);
      if (localEnd > localStart) {
        slices.push({
          localStart,
          localEnd,
          id: seg.id,
          color: seg.color,
        });
      }
    }

    if (slices.length === 0) {
      continue;
    }

    // Wrap slices from right to left so earlier offsets in `span.node` stay valid.
    for (let i = slices.length - 1; i >= 0; i -= 1) {
      const slice = slices[i]!;
      const textNode = span.node;
      const parent = textNode.parentNode;
      if (!parent) {
        continue;
      }
      const value = textNode.nodeValue ?? "";
      const before = value.slice(0, slice.localStart);
      const middle = value.slice(slice.localStart, slice.localEnd);
      const after = value.slice(slice.localEnd);

      const mark = doc.createElement("mark");
      mark.className = "reader-highlight";
      mark.setAttribute("data-highlight-id", slice.id);
      mark.setAttribute("data-highlight-color", slice.color);
      mark.setAttribute("tabindex", "0");
      mark.setAttribute("role", "button");
      mark.setAttribute("aria-label", "Highlighted passage");
      mark.textContent = middle;

      // Update textNode in place to hold `before` so earlier slices still index `textNode`.
      if (after.length > 0) {
        const afterNode = doc.createTextNode(after);
        parent.insertBefore(afterNode, textNode.nextSibling);
      }
      parent.insertBefore(mark, textNode.nextSibling);
      if (before.length > 0) {
        textNode.nodeValue = before;
      } else {
        parent.removeChild(textNode);
      }
    }
  }
}

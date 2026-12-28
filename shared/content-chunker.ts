export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1024;
export const EMBEDDING_VERSION = `openai:${EMBEDDING_MODEL}:${EMBEDDING_DIMENSIONS}:v1`;

export const TARGET_CHUNK_CHARS = 2200;
export const MAX_CHUNK_CHARS = 2800;
export const CHUNK_OVERLAP_CHARS = 330;
export const BREAK_WINDOW_CHARS = 600;
export const MAX_CHUNKS_PER_DOC = 120;

export type SearchCollection =
  | "saved"
  | "bookmark"
  | "brief"
  | "magazine"
  | "highlight";

export type SearchTargetKind = "article" | "magazinePiece" | "highlight";

export function sourceKeyFor(targetKind: SearchTargetKind, id: string): string {
  return `${targetKind}:${id}`;
}

export function scopeKeyFor(
  userId: string,
  collection: SearchCollection,
): string {
  return `${userId}:${collection}`;
}

export type DocumentChunk = {
  seq: number;
  startOffset: number;
  endOffset: number;
  heading?: string;
  text: string;
  anchorText: string;
};

type BreakPoint = {
  pos: number;
  score: number;
  isStrongStructural: boolean;
};

type CodeFenceSpan = {
  start: number;
  end: number;
};

type HeadingEntry = {
  offset: number;
  level: number;
  text: string;
};

const HTML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&mdash;": "—",
  "&ndash;": "–",
  "&hellip;": "…",
  "&lsquo;": "‘",
  "&rsquo;": "’",
  "&ldquo;": "“",
  "&rdquo;": "”",
};

function decodeBasicEntities(input: string): string {
  return input
    .replace(
      /&(?:amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash|hellip|lsquo|rsquo|ldquo|rdquo);/gi,
      (entity) => HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity,
    )
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

function looksLikeHtml(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) {
    return false;
  }
  return (
    /^<(?:!doctype|html|body|article|section|main|div|p|h[1-6]|ul|ol|blockquote|pre|figure)\b/i.test(
      trimmed,
    ) || /<\/(?:p|div|h[1-6]|li|blockquote|pre|article|section)>/i.test(trimmed)
  );
}

function htmlToCleanMarkdown(html: string): string {
  let out = html
    .replace(/\r\n?/g, "\n")
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_m, code: string) => {
      return `\n\n\`\`\`\n${decodeBasicEntities(code.replace(/<[^>]+>/g, "")).trim()}\n\`\`\`\n\n`;
    })
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
      const hashes = "#".repeat(Math.min(6, Math.max(1, Number(level))));
      const clean = decodeBasicEntities(inner.replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      return clean ? `\n\n${hashes} ${clean}\n\n` : "\n\n";
    })
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
      const clean = decodeBasicEntities(inner.replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      return clean ? `\n\n> ${clean}\n\n` : "\n\n";
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
      const clean = decodeBasicEntities(inner.replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
      return clean ? `\n- ${clean}` : "";
    })
    .replace(/<hr\b[^>]*\/?>/gi, "\n\n---\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|header|footer|ul|ol|figure|figcaption|table|tr)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");

  out = decodeBasicEntities(out);
  return cleanMarkdownForIndex(out);
}

function cleanMarkdownForIndex(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    // Replace markdown images with concise alt text (drops verbose CDN/data URLs).
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => {
      const cleanAlt = alt.trim();
      return cleanAlt.length >= 6 && cleanAlt.length <= 140 ? cleanAlt : "";
    })
    // Keep anchor label text without noisy tracking query strings.
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]*\)/g, "$1")
    // Collapse excess horizontal spaces while preserving newlines & indentation inside code blocks.
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Normalize HTML or Markdown article body into clean, structure-preserving Markdown for chunking. */
export function normalizeBodyForChunking(body: string): string {
  const trimmed = body.trim();
  if (!trimmed) {
    return "";
  }
  return looksLikeHtml(trimmed)
    ? htmlToCleanMarkdown(trimmed)
    : cleanMarkdownForIndex(trimmed);
}

/** Stable SHA-256 hex digest (works in Node, Edge, and Convex default runtime). */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export async function computeContentHash(args: {
  collection: SearchCollection;
  title: string;
  body: string;
  author?: string;
  sourceLabel?: string;
}): Promise<string> {
  const payload = JSON.stringify([
    args.collection,
    args.title.trim(),
    args.author?.trim() ?? "",
    args.sourceLabel?.trim() ?? "",
    args.body,
  ]);
  return await sha256Hex(payload);
}

function findCodeFences(text: string): CodeFenceSpan[] {
  const spans: CodeFenceSpan[] = [];
  const regex = /^[ \t]*```/gm;
  let openStart: number | null = null;
  let match = regex.exec(text);
  while (match) {
    if (openStart === null) {
      openStart = match.index;
    } else {
      const lineEnd = text.indexOf("\n", match.index);
      spans.push({
        start: openStart,
        end: lineEnd === -1 ? text.length : lineEnd + 1,
      });
      openStart = null;
    }
    match = regex.exec(text);
  }
  if (openStart !== null) {
    spans.push({ start: openStart, end: text.length });
  }
  return spans;
}

function isInsideCodeFence(pos: number, fences: readonly CodeFenceSpan[]): boolean {
  for (const fence of fences) {
    if (pos > fence.start && pos < fence.end) {
      return true;
    }
    if (fence.start >= pos) {
      break;
    }
  }
  return false;
}

function scanBreakPoints(
  text: string,
  fences: readonly CodeFenceSpan[],
): BreakPoint[] {
  const byPos = new Map<number, BreakPoint>();
  const record = (pos: number, score: number, isStrongStructural: boolean) => {
    if (pos <= 0 || pos >= text.length) {
      return;
    }
    if (isInsideCodeFence(pos, fences)) {
      return;
    }
    const existing = byPos.get(pos);
    if (!existing || score > existing.score) {
      byPos.set(pos, { pos, score, isStrongStructural });
    }
  };

  // Line-start structural markers (headings, code fence boundaries, horizontal rules, list items).
  let lineStart = 0;
  while (lineStart < text.length) {
    const nextNewline = text.indexOf("\n", lineStart);
    const lineEnd = nextNewline === -1 ? text.length : nextNewline;
    const line = text.slice(lineStart, lineEnd);

    if (lineStart > 0) {
      const headingMatch = line.match(/^(#{1,6})\s+\S/);
      if (headingMatch) {
        const level = headingMatch[1]!.length;
        const score = 110 - level * 10; // H1=100, H2=90, H3=80, H4=70, H5=60, H6=50
        record(lineStart, score, score >= 80);
      } else if (/^[ \t]*```/.test(line)) {
        record(lineStart, 80, true);
      } else if (/^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/.test(line)) {
        record(lineStart, 60, false);
      } else if (/^[ \t]*(?:[-*+]|\d+\.)\s+/.test(line)) {
        record(lineStart, 5, false);
      }
    }

    if (nextNewline === -1) {
      break;
    }

    // Blank line vs single newline.
    if (text[nextNewline + 1] === "\n") {
      let afterBlank = nextNewline + 1;
      while (afterBlank < text.length && text[afterBlank] === "\n") {
        afterBlank += 1;
      }
      record(afterBlank, 20, false);
    } else {
      record(nextNewline + 1, 1, false);
    }

    lineStart = nextNewline + 1;
  }

  return Array.from(byPos.values()).sort((a, b) => a.pos - b.pos);
}

function scanHeadings(
  text: string,
  fences: readonly CodeFenceSpan[],
): HeadingEntry[] {
  const headings: HeadingEntry[] = [];
  const regex = /^(#{1,6})\s+(.+)$/gm;
  let match = regex.exec(text);
  while (match) {
    if (!isInsideCodeFence(match.index, fences)) {
      const clean = match[2]!
        .replace(/\s+#+\s*$/, "")
        .replace(/[*_`~]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (clean) {
        headings.push({
          offset: match.index,
          level: match[1]!.length,
          text: clean.slice(0, 140),
        });
      }
    }
    match = regex.exec(text);
  }
  return headings;
}

function headingAtOffset(
  headings: readonly HeadingEntry[],
  offset: number,
  chunkEnd: number,
): string | undefined {
  let latest: HeadingEntry | undefined;
  for (const heading of headings) {
    if (heading.offset <= offset) {
      latest = heading;
    } else if (heading.offset < Math.min(chunkEnd, offset + 180)) {
      // If the chunk itself opens with a heading, prefer that heading.
      return heading.text;
    } else {
      break;
    }
  }
  return latest?.text;
}

function avoidSurrogateSplit(text: string, index: number): number {
  if (index <= 0 || index >= text.length) {
    return index;
  }
  const prev = text.charCodeAt(index - 1);
  const curr = text.charCodeAt(index);
  if (prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff) {
    return index - 1;
  }
  return index;
}

function snapForwardToBoundary(text: string, pos: number, limit: number): number {
  const clamped = avoidSurrogateSplit(text, Math.max(0, Math.min(pos, limit)));
  if (clamped === 0 || clamped >= limit) {
    return clamped;
  }
  // Prefer starting on a fresh line within 120 chars if one exists.
  const newline = text.indexOf("\n", clamped);
  if (newline !== -1 && newline + 1 < limit && newline - clamped <= 120) {
    return newline + 1;
  }
  // Otherwise advance past a partial word.
  if (!/\s/.test(text[clamped - 1] ?? " ")) {
    const space = text.slice(clamped, Math.min(limit, clamped + 40)).search(/\s/);
    if (space !== -1) {
      return clamped + space + 1;
    }
  }
  return clamped;
}

/** Extract a clean prose anchor phrase from a chunk so Reader can locate & flash it. */
export function extractAnchorText(chunkText: string): string {
  const lines = chunkText
    .split("\n")
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith("#") &&
        !line.startsWith("```") &&
        !/^(?:---+|\*\*\*+|___+)$/.test(line),
    );
  const candidate = (lines[0] ?? chunkText)
    .replace(/^>\s*/, "")
    .replace(/^(?:[-*+]|\d+\.)\s+/, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (candidate.length <= 110) {
    return candidate;
  }
  const sliced = candidate.slice(0, 110);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace >= 50 ? sliced.slice(0, lastSpace) : sliced).trim();
}

export type ChunkOptions = {
  targetChars?: number;
  maxChars?: number;
  overlapChars?: number;
  breakWindowChars?: number;
  maxChunks?: number;
};

/**
 * QMD-adapted scored-breakpoint Markdown chunker:
 * Cuts near `targetChars` using squared distance decay over structural break points
 * while protecting fenced code blocks and tracking active section headings.
 */
export function chunkMarkdownDocument(
  rawBody: string,
  options: ChunkOptions = {},
): DocumentChunk[] {
  const normalized = normalizeBodyForChunking(rawBody);
  if (!normalized) {
    return [];
  }

  const targetChars = Math.max(200, options.targetChars ?? TARGET_CHUNK_CHARS);
  const maxChars = Math.max(targetChars, options.maxChars ?? MAX_CHUNK_CHARS);
  const overlapChars = Math.max(
    0,
    Math.min(Math.floor(targetChars * 0.4), options.overlapChars ?? CHUNK_OVERLAP_CHARS),
  );
  const breakWindow = Math.max(100, options.breakWindowChars ?? BREAK_WINDOW_CHARS);
  const maxChunks = Math.max(1, options.maxChunks ?? MAX_CHUNKS_PER_DOC);

  if (normalized.length <= maxChars) {
    const fences = findCodeFences(normalized);
    const headings = scanHeadings(normalized, fences);
    const heading = headingAtOffset(headings, 0, normalized.length);
    return [
      {
        seq: 0,
        startOffset: 0,
        endOffset: normalized.length,
        ...(heading ? { heading } : {}),
        text: normalized,
        anchorText: extractAnchorText(normalized),
      },
    ];
  }

  const fences = findCodeFences(normalized);
  const breakPoints = scanBreakPoints(normalized, fences);
  const headings = scanHeadings(normalized, fences);

  const chunks: DocumentChunk[] = [];
  let start = 0;

  while (start < normalized.length && chunks.length < maxChunks) {
    const remaining = normalized.length - start;
    if (remaining <= maxChars) {
      const rawSlice = normalized.slice(start);
      const trimmed = rawSlice.trim();
      if (trimmed) {
        const leadWs = rawSlice.length - rawSlice.trimStart().length;
        const chunkStart = start + leadWs;
        const chunkEnd = chunkStart + trimmed.length;
        const heading = headingAtOffset(headings, chunkStart, chunkEnd);
        chunks.push({
          seq: chunks.length,
          startOffset: chunkStart,
          endOffset: chunkEnd,
          ...(heading ? { heading } : {}),
          text: trimmed,
          anchorText: extractAnchorText(trimmed),
        });
      }
      break;
    }

    const targetEnd = Math.min(normalized.length, start + targetChars);
    const windowMin = Math.max(start + Math.floor(targetChars * 0.45), targetEnd - breakWindow);
    const windowMax = Math.min(normalized.length, start + maxChars);

    let chosen: BreakPoint | null = null;
    let chosenFinalScore = -1;

    for (const bp of breakPoints) {
      if (bp.pos < windowMin) {
        continue;
      }
      if (bp.pos > windowMax) {
        break;
      }
      const distance = Math.abs(targetEnd - bp.pos);
      const ratio = Math.min(1, distance / breakWindow);
      const decayed = bp.score * (1 - ratio * ratio * 0.7);
      if (decayed > chosenFinalScore) {
        chosenFinalScore = decayed;
        chosen = bp;
      }
    }

    let cutPos: number;
    let strongCut = false;
    if (chosen) {
      cutPos = chosen.pos;
      strongCut = chosen.isStrongStructural;
    } else {
      // Fallback: nearest whitespace before maxChars, avoiding surrogate splits.
      const hardMax = avoidSurrogateSplit(normalized, windowMax);
      const fallbackSlice = normalized.slice(start, hardMax);
      const lastSpace = fallbackSlice.lastIndexOf(" ");
      cutPos =
        lastSpace > Math.floor(targetChars * 0.5)
          ? start + lastSpace + 1
          : hardMax;
    }

    if (cutPos <= start) {
      cutPos = avoidSurrogateSplit(
        normalized,
        Math.min(normalized.length, start + targetChars),
      );
    }

    const rawSlice = normalized.slice(start, cutPos);
    const trimmed = rawSlice.trim();
    if (trimmed) {
      const leadWs = rawSlice.length - rawSlice.trimStart().length;
      const chunkStart = start + leadWs;
      const chunkEnd = chunkStart + trimmed.length;
      const heading = headingAtOffset(headings, chunkStart, chunkEnd);
      chunks.push({
        seq: chunks.length,
        startOffset: chunkStart,
        endOffset: chunkEnd,
        ...(heading ? { heading } : {}),
        text: trimmed,
        anchorText: extractAnchorText(trimmed),
      });
    }

    if (cutPos >= normalized.length) {
      break;
    }

    // Start cleanly at major structural boundaries (H1-H3 / code fence); overlap prose continuations.
    const nextStart = strongCut || overlapChars === 0
      ? cutPos
      : snapForwardToBoundary(normalized, cutPos - overlapChars, cutPos);

    start = nextStart > start ? nextStart : cutPos;
  }

  return chunks;
}

/** Format a chunk with title + heading context for embedding (QMD remote-embed pattern). */
export function formatChunkForEmbedding(args: {
  title: string;
  heading?: string;
  sourceLabel?: string;
  text: string;
}): string {
  const headerParts = [args.title.trim()];
  if (args.heading?.trim() && args.heading.trim() !== args.title.trim()) {
    headerParts.push(args.heading.trim());
  }
  const header = headerParts.filter(Boolean).join(" — ");
  const prefix = args.sourceLabel?.trim()
    ? `${header} (${args.sourceLabel.trim()})`
    : header;
  return prefix ? `${prefix}\n\n${args.text}` : args.text;
}

/** Format searchable text stored in Convex's searchIndex (matches title, heading, author, source, body). */
export function formatChunkForLexicalIndex(args: {
  title: string;
  heading?: string;
  author?: string;
  sourceLabel?: string;
  text: string;
}): string {
  return [
    args.title.trim(),
    args.heading?.trim(),
    args.author?.trim(),
    args.sourceLabel?.trim(),
    args.text,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Mean-pool chunk embeddings and L2-normalize into a single document vector (zero extra API calls). */
export function meanPoolNormalize(vectors: readonly (readonly number[])[]): number[] {
  if (vectors.length === 0) {
    return [];
  }
  const dims = vectors[0]!.length;
  if (dims === 0) {
    return [];
  }
  const sum = new Array<number>(dims).fill(0);
  let validCount = 0;
  for (const vec of vectors) {
    if (vec.length !== dims) {
      continue;
    }
    for (let i = 0; i < dims; i += 1) {
      sum[i]! += vec[i]!;
    }
    validCount += 1;
  }
  if (validCount === 0) {
    return [];
  }
  let normSq = 0;
  for (let i = 0; i < dims; i += 1) {
    sum[i]! /= validCount;
    normSq += sum[i]! * sum[i]!;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0 || !Number.isFinite(norm)) {
    return sum;
  }
  for (let i = 0; i < dims; i += 1) {
    sum[i]! /= norm;
  }
  return sum;
}

export function cosineSimilarity(
  a: readonly number[],
  b: readonly number[],
): number {
  if (a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0 || !Number.isFinite(denom)) {
    return 0;
  }
  return dot / denom;
}

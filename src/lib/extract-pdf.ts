import {
  extractTextItems,
  getDocumentProxy,
  getMeta,
  type StructuredTextItem,
} from "unpdf";
import type { ExtractedArticle } from "./extract-article";

const MAX_BODY_CHARS = 700_000;
const EXCERPT_CHARS = 240;

export async function extractArticleFromPdf(
  bytes: Uint8Array,
  url: string,
): Promise<ExtractedArticle> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(bytes);
    const extracted = await extractTextItems(pdf);
    const meta = await getMeta(pdf).catch(() => null);
    const body = pagesToMarkdown(extracted.items);
    const bodyHtml = limitBody(body);
    if (!bodyHtml || countWords(bodyHtml) === 0) {
      throw new Error("That PDF has no extractable text.");
    }
    const title = titleFromMeta(meta) ?? titleFromOpening(body) ?? titleFromPdfUrl(url);
    const author = authorFromMeta(meta);
    const excerpt = bodyHtml.slice(0, EXCERPT_CHARS).trim();
    return {
      url,
      title,
      ...(author ? { author } : {}),
      source: sourceFromUrl(url),
      ...(excerpt ? { excerpt } : {}),
      bodyHtml,
      wordCount: countWords(bodyHtml),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "That PDF has no extractable text." ||
        error.message === "That PDF is encrypted.")
    ) {
      throw error;
    }
    if (isEncryptedPdfError(error)) {
      throw new Error("That PDF is encrypted.", { cause: error });
    }
    throw new Error("Could not extract text from that PDF.", { cause: error });
  } finally {
    if (pdf) {
      await pdf.loadingTask.destroy().catch(() => {});
    }
  }
}

function isEncryptedPdfError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  if (name === "PasswordException") {
    return true;
  }
  const message =
    "message" in error && typeof error.message === "string" ? error.message : "";
  return /password/i.test(message);
}

function titleFromMeta(
  meta: Awaited<ReturnType<typeof getMeta>> | null,
): string | undefined {
  return (
    cleanMetaText(meta?.info.Title) ??
    cleanMetaText(meta?.metadata?.get("dc:title"))
  );
}

function authorFromMeta(
  meta: Awaited<ReturnType<typeof getMeta>> | null,
): string | undefined {
  return (
    cleanMetaText(meta?.info.Author) ??
    cleanMetaText(meta?.metadata?.get("dc:creator"))
  );
}

function cleanMetaText(value: unknown): string | undefined {
  const text = Array.isArray(value)
    ? value.filter((item) => typeof item === "string").join(", ")
    : typeof value === "string"
      ? value
      : "";
  const cleaned = text.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

function titleFromOpening(body: string): string | undefined {
  const first = body.split(/\n\s*\n/, 1)[0]?.replace(/\s+/g, " ").trim() ?? "";
  if (
    first.length >= 8 &&
    first.length <= 140 &&
    /[A-Za-z]/.test(first) &&
    !/[.!?]$/.test(first)
  ) {
    return first;
  }
  return undefined;
}

function titleFromPdfUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split("/").filter(Boolean).pop() ?? "";
    let name = segment;
    try {
      name = decodeURIComponent(segment);
    } catch {
      name = segment;
    }
    const spaced = name
      .replace(/\.pdf$/i, "")
      .replace(/_+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (spaced) {
      return spaced;
    }
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return "PDF";
  }
}

function sourceFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

type TextLine = {
  y: number;
  height: number;
  text: string;
};

function pagesToMarkdown(pages: StructuredTextItem[][]): string {
  const paragraphs: string[] = [];
  for (const page of pages) {
    paragraphs.push(...linesToParagraphs(pageToLines(page)));
  }
  return paragraphs.join("\n\n");
}

function pageToLines(items: StructuredTextItem[]): TextLine[] {
  const lines: TextLine[] = [];
  for (const item of items) {
    const text = item.str.replace(/\u0000/g, "").replace(/\f/g, "");
    if (!text) {
      continue;
    }
    const height = lineHeight(item);
    const last = lines[lines.length - 1];
    const sameLine =
      last !== undefined &&
      Math.abs(last.y - item.y) <= Math.max(last.height, height) * 0.5;
    if (last && sameLine) {
      last.text = joinParts(last.text, text);
      last.height = Math.max(last.height, height);
      continue;
    }
    lines.push({ y: item.y, height, text });
  }
  return lines
    .map((line) => ({ ...line, text: line.text.replace(/[ \t]{2,}/g, " ").trim() }))
    .filter((line) => line.text.length > 0);
}

function lineHeight(item: StructuredTextItem): number {
  if (item.height > 0) {
    return item.height;
  }
  if (item.fontSize > 0) {
    return item.fontSize;
  }
  return 12;
}

function joinParts(current: string, next: string): string {
  if (!current) {
    return next;
  }
  if (/\s$/.test(current) || /^\s/.test(next)) {
    return current + next;
  }
  return `${current} ${next}`;
}

function smallestLineGap(lines: TextLine[]): number {
  let spacing = Number.POSITIVE_INFINITY;
  for (let index = 1; index < lines.length; index++) {
    const previous = lines[index - 1];
    const line = lines[index];
    if (!previous || !line) {
      continue;
    }
    const gap = previous.y - line.y;
    if (gap > 1 && gap < spacing) {
      spacing = gap;
    }
  }
  return spacing;
}

function linesToParagraphs(lines: TextLine[]): string[] {
  const lineGap = smallestLineGap(lines);
  const paragraphGap = Number.isFinite(lineGap)
    ? Math.max(lineGap * 1.65, lineGap + 4)
    : Number.POSITIVE_INFINITY;
  const paragraphs: string[][] = [];
  let block: string[] = [];
  let previous: TextLine | undefined;
  for (const line of lines) {
    const delta = previous ? previous.y - line.y : 0;
    const newParagraph =
      previous !== undefined && (delta < -1 || delta > paragraphGap);
    if (newParagraph && block.length > 0) {
      paragraphs.push(block);
      block = [];
    }
    block.push(line.text);
    previous = line;
  }
  if (block.length > 0) {
    paragraphs.push(block);
  }
  return paragraphs
    .map((paragraph) => joinWrappedLines(paragraph))
    .filter((paragraph) => paragraph.length > 0 && !isPageLabel(paragraph));
}

function isPageLabel(paragraph: string): boolean {
  return /^(?:page\s+)?\d{1,4}$/i.test(paragraph);
}

function joinWrappedLines(lines: string[]): string {
  let text = "";
  for (const line of lines) {
    if (!text) {
      text = line;
      continue;
    }
    if (text.endsWith("\u00ad") && /^[A-Za-z]/.test(line)) {
      text = `${text.slice(0, -1)}${line}`;
      continue;
    }
    if (/[a-z]-$/.test(text) && /^[a-z]/.test(line)) {
      text = `${text.slice(0, -1)}${line}`;
      continue;
    }
    text = `${text} ${line}`;
  }
  return text.replace(/[ \t]{2,}/g, " ").trim();
}

function countWords(body: string): number {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`~]/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) {
    return 0;
  }
  return text.split(" ").length;
}

function limitBody(markdown: string): string {
  if (markdown.length <= MAX_BODY_CHARS) {
    return markdown;
  }
  return `${markdown.slice(0, MAX_BODY_CHARS)}\n\n…`;
}

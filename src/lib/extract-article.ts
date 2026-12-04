import {
  addTransformations,
  extract,
  extractFromHtml,
  removeTransformations,
  type ArticleData,
} from "@extractus/article-extractor";
import {
  htmlToMarkdown,
  isPlaceholderImageSrc,
  pickBestSrcsetUrl,
} from "./html-to-markdown";

const USER_AGENT =
  "Mozilla/5.0 (compatible; Reader/0.1; +https://localhost) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const MAX_BODY_CHARS = 700_000;

const ALL_URLS_PATTERN = /.*/;

const UNLIKELY_CANDIDATE_RE =
  /-ad-|ai2html|banner|breadcrumbs|combx|comment|community|cover-wrap|disqus|extra|footer|gdpr|header|legends|menu|related|remark|replies|rss|shoutbox|sidebar|skyscraper|social|sponsor|supplemental|ad-break|agegate|pagination|pager|popup|yom-remote/i;

const NON_CONTENT_WRAPPER_RE =
  /\b(social|share|related|nav|menu|footer|header|sidebar|comment|promo|sponsor|ad|ads|advert|card|avatar|author|widget|modal|lightbox|dialog|dropdown)\b|related-posts|author-bio|author-info|post-footer|post-header/i;

const CHROME_ANCESTOR_TAGS = new Set(["NAV", "HEADER", "FOOTER", "ASIDE"]);

const LAZY_SRC_ATTRS = [
  "data-src",
  "data-lazy-src",
  "data-original",
  "data-orig-file",
  "data-actualsrc",
  "data-image-src",
  "data-hi-res-src",
  "data-full-url",
  "data-url",
] as const;

const LAZY_SRCSET_ATTRS = [
  "data-srcset",
  "data-lazy-srcset",
  "srcset",
] as const;

function hasChromeAncestor(el: Element): boolean {
  let parent = el.parentElement;
  while (parent) {
    if (CHROME_ANCESTOR_TAGS.has(parent.tagName.toUpperCase())) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function sanitizeUtilityClasses(classAttr: string): string {
  let cleaned = classAttr;
  for (let i = 0; i < 4; i++) {
    const next = cleaned.replace(/\[[^[\]]*\]/g, "");
    if (next === cleaned) {
      break;
    }
    cleaned = next;
  }
  return cleaned
    .replace(/\b(?:[a-z0-9@!_-]+:)*scroll-[mp][trblxyse]?-\S*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function resolveImageFromNoscript(noscript: Element): string {
  const raw = noscript.innerHTML?.trim();
  if (!raw || !/<img\b/i.test(raw)) {
    return "";
  }
  const srcMatch = raw.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  const src = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? "";
  if (src && !isPlaceholderImageSrc(src)) {
    return src.trim();
  }
  const srcsetMatch = raw.match(
    /\bsrcset\s*=\s*(?:"([^"]+)"|'([^']+)')/i,
  );
  const srcset = srcsetMatch?.[1] ?? srcsetMatch?.[2] ?? "";
  return pickBestSrcsetUrl(srcset);
}

function resolveDocumentImageSrc(img: Element): string {
  const current = img.getAttribute("src");
  if (current && !isPlaceholderImageSrc(current)) {
    return current.trim();
  }
  for (const attr of LAZY_SRC_ATTRS) {
    const val = img.getAttribute(attr);
    if (val && !isPlaceholderImageSrc(val)) {
      return val.trim();
    }
  }
  for (const attr of LAZY_SRCSET_ATTRS) {
    const best = pickBestSrcsetUrl(img.getAttribute(attr));
    if (best) {
      return best;
    }
  }
  const parent = img.parentElement;
  if (parent && parent.tagName.toUpperCase() === "PICTURE") {
    for (const source of Array.from(parent.getElementsByTagName("source"))) {
      for (const attr of LAZY_SRCSET_ATTRS) {
        const best = pickBestSrcsetUrl(source.getAttribute(attr));
        if (best) {
          return best;
        }
      }
      const sourceSrc = source.getAttribute("src");
      if (sourceSrc && !isPlaceholderImageSrc(sourceSrc)) {
        return sourceSrc.trim();
      }
    }
  }
  for (const sibling of [img.previousElementSibling, img.nextElementSibling]) {
    if (sibling && sibling.tagName.toUpperCase() === "NOSCRIPT") {
      const fromNoscript = resolveImageFromNoscript(sibling);
      if (fromNoscript) {
        return fromNoscript;
      }
    }
  }
  return "";
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) {
    return;
  }
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

function isFigureOnlyContainer(el: Element): boolean {
  let figureCount = 0;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 1) {
      if ((child as Element).tagName.toUpperCase() !== "FIGURE") {
        return false;
      }
      figureCount += 1;
    } else if (child.nodeType === 3 && child.textContent?.trim()) {
      return false;
    }
  }
  return figureCount > 0;
}

function prepareArticleImages(doc: Document): Document {
  // 1. Strip Tailwind arbitrary bracket utilities (e.g. `scroll-mt-[calc(...var(--header-h)...)]`)
  // so Readability does not falsely discard `<figure>` blocks or headings as `header`/`scroll`.
  for (const el of Array.from(doc.querySelectorAll("[class]"))) {
    const cls = el.getAttribute("class") ?? "";
    if (cls.includes("[") || /scroll-[mp]/i.test(cls)) {
      el.setAttribute("class", sanitizeUtilityClasses(cls));
    }
  }

  // 2. Promote lazy-loaded image sources and drop duplicate placeholder `<img>` siblings.
  for (const img of Array.from(doc.getElementsByTagName("img"))) {
    const isExplicitPlaceholder = img.hasAttribute("data-image-placeholder");
    const resolved = isExplicitPlaceholder ? "" : resolveDocumentImageSrc(img);
    if (resolved) {
      img.setAttribute("src", resolved);
      continue;
    }
    if (isExplicitPlaceholder || isPlaceholderImageSrc(img.getAttribute("src"))) {
      const parent = img.parentElement;
      if (!parent) {
        continue;
      }
      const hasRealSibling = Array.from(parent.getElementsByTagName("img")).some(
        (other) =>
          other !== img &&
          !other.hasAttribute("data-image-placeholder") &&
          Boolean(resolveDocumentImageSrc(other)),
      );
      if (hasRealSibling) {
        parent.removeChild(img);
      }
    }
  }

  // 3. Unwrap neutral `<div>` wrappers whose only meaningful children are `<figure>` elements
  // (e.g. Substack `.captioned-image-container` and CSS grid multi-figure galleries) so
  // Readability's `_cleanConditionally(div)` does not delete them for link density or p/img ratio.
  const divsBottomUp = Array.from(doc.getElementsByTagName("div")).reverse();
  for (const div of divsBottomUp) {
    if (!div.parentNode || hasChromeAncestor(div)) {
      continue;
    }
    const marker = `${div.getAttribute("class") ?? ""} ${div.getAttribute("id") ?? ""}`;
    if (UNLIKELY_CANDIDATE_RE.test(marker) || NON_CONTENT_WRAPPER_RE.test(marker)) {
      continue;
    }
    if (isFigureOnlyContainer(div)) {
      unwrapElement(div);
    }
  }

  // 4. Protect non-chrome media `<div>`s containing `<picture>` or `<img>` from Readability's
  // negative `/media/i` class weight (e.g. `.dynamic_media`, `.wp-block-media-text__media`).
  for (const div of Array.from(doc.getElementsByTagName("div"))) {
    const cls = div.getAttribute("class") ?? "";
    if (!/media/i.test(cls) || hasChromeAncestor(div)) {
      continue;
    }
    const marker = `${cls} ${div.getAttribute("id") ?? ""}`;
    if (UNLIKELY_CANDIDATE_RE.test(marker) || NON_CONTENT_WRAPPER_RE.test(marker)) {
      continue;
    }
    if (
      div.getElementsByTagName("img").length > 0 ||
      div.getElementsByTagName("picture").length > 0
    ) {
      div.setAttribute("class", cls.replace(/media/gi, "figure"));
    }
  }

  return doc;
}

function unwrapNextImageProxy(src: string): string {
  try {
    const parsed = new URL(src);
    if (parsed.pathname === "/_next/image") {
      const inner = parsed.searchParams.get("url");
      if (inner && /^https?:\/\//i.test(inner)) {
        return inner;
      }
    }
  } catch {
    return src;
  }
  return src;
}

function normalizeExtractedImages(doc: Document): Document {
  for (const img of Array.from(doc.getElementsByTagName("img"))) {
    const resolved = resolveDocumentImageSrc(img);
    if (resolved) {
      img.setAttribute("src", unwrapNextImageProxy(resolved));
    }
  }
  return doc;
}

// Keep registration idempotent across Next.js HMR reloads because `@extractus/article-extractor`
// lives in `serverExternalPackages` and retains its transformation registry across reloads.
removeTransformations([ALL_URLS_PATTERN]);
addTransformations({
  patterns: [ALL_URLS_PATTERN],
  pre: prepareArticleImages,
  post: normalizeExtractedImages,
});

export type ExtractedArticle = {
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

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Paste a URL to save.");
  }
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error("That does not look like a valid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs can be saved.");
  }
  parsed.hash = "";
  return parsed.toString();
}

function sourceFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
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

const MAX_PDF_BYTES = 20 * 1024 * 1024;

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46] as const;

function fetchDocument(articleUrl: string): Promise<Response> {
  return fetch(articleUrl, {
    headers: {
      "user-agent": USER_AGENT,
      accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8",
    },
    redirect: "follow",
  });
}

function isPdfContentType(contentType: string): boolean {
  return contentType.toLowerCase().includes("application/pdf");
}

function declaredLength(response: Response): number | undefined {
  const raw = response.headers.get("content-length");
  if (!raw) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value;
}

function startsWithPdf(bytes: Uint8Array): boolean {
  return PDF_HEADER.every((byte, index) => bytes[index] === byte);
}

function leadingBytes(chunks: Uint8Array[], next?: Uint8Array): Uint8Array {
  const header = new Uint8Array(PDF_HEADER.length);
  let filled = 0;
  for (const source of next ? [...chunks, next] : chunks) {
    const take = Math.min(source.byteLength, header.length - filled);
    if (take > 0) {
      header.set(source.subarray(0, take), filled);
      filled += take;
    }
    if (filled === header.length) {
      break;
    }
  }
  return header.subarray(0, filled);
}

function concatBytes(chunks: Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readDocumentBytes(
  response: Response,
  pdfHint: boolean,
): Promise<Uint8Array> {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if ((pdfHint || startsWithPdf(bytes)) && bytes.byteLength > MAX_PDF_BYTES) {
      throw new Error("That PDF is too large to save.");
    }
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let pdf = pdfHint;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      if (!pdf && startsWithPdf(leadingBytes(chunks, value))) {
        pdf = true;
      }
      if (pdf && total + value.byteLength > MAX_PDF_BYTES) {
        throw new Error("That PDF is too large to save.");
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return concatBytes(chunks, total);
}

async function loadDocument(
  url: string,
): Promise<{ bytes: Uint8Array; pdf: boolean }> {
  const response = await fetchDocument(url);
  if (response.status >= 400) {
    throw new Error(`Request failed with error code ${response.status}`);
  }
  const pdfHint = isPdfContentType(response.headers.get("content-type") ?? "");
  const declared = declaredLength(response);
  if (pdfHint && declared !== undefined && declared > MAX_PDF_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error("That PDF is too large to save.");
  }
  const bytes = await readDocumentBytes(response, pdfHint);
  return { bytes, pdf: pdfHint || startsWithPdf(bytes) };
}

function formatExtractedArticle(
  article: ArticleData | null,
  url: string,
): ExtractedArticle {
  if (!article) {
    throw new Error("Could not extract article content from that URL.");
  }

  const title = article.title?.trim() || new URL(url).hostname;
  const bodyHtml = limitBody(htmlToMarkdown(article.content ?? ""));
  if (!bodyHtml) {
    throw new Error("That page did not include readable article text.");
  }

  const publishedAt = article.published
    ? Date.parse(article.published)
    : undefined;

  const author = article.author?.trim() || undefined;
  const source = article.source?.trim() || sourceFromUrl(article.url || url);
  const excerpt = article.description?.trim() || undefined;
  const imageUrl = article.image?.trim() || undefined;

  return {
    url: article.url || url,
    title,
    author,
    source,
    publishedAt:
      publishedAt !== undefined && !Number.isNaN(publishedAt)
        ? publishedAt
        : undefined,
    excerpt,
    imageUrl,
    bodyHtml,
    wordCount: countWords(bodyHtml),
  };
}

export async function extractArticleFromHtml(
  html: string,
  rawUrl: string,
): Promise<ExtractedArticle> {
  const url = normalizeUrl(rawUrl);
  const article = await extractFromHtml(html, url);
  return formatExtractedArticle(article, url);
}

export async function extractArticle(rawUrl: string): Promise<ExtractedArticle> {
  const url = normalizeUrl(rawUrl);
  const document = await loadDocument(url);
  if (document.pdf) {
    const { extractArticleFromPdf } = await import("./extract-pdf");
    return extractArticleFromPdf(document.bytes, url);
  }
  const article = await extract(url, undefined, async () => {
    return new Response(Buffer.from(document.bytes), { status: 200 });
  });
  return formatExtractedArticle(article, url);
}

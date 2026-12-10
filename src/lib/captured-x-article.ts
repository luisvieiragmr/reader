import { parseHTML } from "linkedom";
import { z } from "zod";
import { canonicalXArticleUrl } from "../../shared/x-article-url";
import { HttpError } from "./convex-request";
import type { ExtractedArticle } from "./extract-article";
import { htmlToMarkdown } from "./html-to-markdown";

export const MAX_SAFARI_ARTICLE_REQUEST_BYTES = 1024 * 1024;
export const OPEN_X_ARTICLE = "Open the full X article, wait for it to load, then save again.";

const captureSchema = z.object({
  kind: z.literal("x-article"),
  url: z.string().max(8192),
  title: z.string().trim().min(1).max(500),
  author: z.string().trim().max(200).optional(),
  publishedAt: z.number().finite().nonnegative().optional(),
  html: z.string().min(1).max(700_000),
}).strict();

const allowedTags = new Set([
  "P", "DIV", "SPAN", "H1", "H2", "H3", "H4", "H5", "H6", "A", "IMG",
  "STRONG", "B", "EM", "I", "U", "S", "DEL", "CODE", "PRE", "BLOCKQUOTE",
  "UL", "OL", "LI", "FIGURE", "FIGCAPTION", "BR", "HR", "TABLE", "THEAD",
  "TBODY", "TFOOT", "TR", "TH", "TD", "SUP", "SUB",
]);
const discard = "script,style,iframe,object,embed,svg,math,form,input,textarea,select,button,canvas,video,audio,template,noscript,link,meta,[hidden],[aria-hidden=true],[inert]";

function safeUrl(value: string | null, base: string, image: boolean) {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return ["http:", "https:", ...(image ? [] : ["mailto:"])].includes(url.protocol)
      && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function extractCapturedXArticle(value: unknown, requestedUrl: string): ExtractedArticle {
  const parsed = captureSchema.safeParse(value);
  if (!parsed.success) throw new HttpError("Invalid X article capture. Save the article again from Safari.", 400);
  const capture = parsed.data;
  const url = canonicalXArticleUrl(requestedUrl);
  if (!url || canonicalXArticleUrl(capture.url) !== url) {
    throw new HttpError("The X page changed. Save the article again from its own tab.", 400);
  }

  // Captures are untrusted input. Sanitize on the server even though the extension
  // also removes page scripts, controls, styling and unrelated content.
  const { document } = parseHTML("<html><body></body></html>");
  document.body.innerHTML = capture.html;
  for (const element of document.body.querySelectorAll(discard)) element.remove();
  for (const element of Array.from(document.body.querySelectorAll("*")).reverse()) {
    if (!allowedTags.has(element.tagName)) {
      element.replaceWith(...Array.from(element.childNodes));
      continue;
    }
    const href = element.tagName === "A" ? safeUrl(element.getAttribute("href"), url, false) : null;
    const src = element.tagName === "IMG" ? safeUrl(element.getAttribute("src"), url, true) : null;
    const alt = element.getAttribute("alt");
    const start = element.tagName === "OL" ? element.getAttribute("start") : null;
    for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name);
    if (href) element.setAttribute("href", href);
    if (src) {
      element.setAttribute("src", src);
      element.setAttribute("alt", (alt ?? "").slice(0, 1000));
    } else if (element.tagName === "IMG") {
      element.remove();
    }
    if (start && /^\d{1,6}$/.test(start)) element.setAttribute("start", start);
  }

  const text = document.body.textContent?.replace(/\s+/g, " ").trim() ?? "";
  if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 80 || text === capture.title) {
    throw new HttpError(OPEN_X_ARTICLE, 422);
  }
  const bodyHtml = htmlToMarkdown(document.body.innerHTML);
  if (!bodyHtml) throw new HttpError(OPEN_X_ARTICLE, 422);
  // Convex documents have a byte limit. Reject oversize captures instead of
  // silently truncating an article and reporting a successful save.
  if (Buffer.byteLength(bodyHtml, "utf8") > 700_000) {
    throw new HttpError("This X article is too large to save.", 413);
  }
  return {
    url,
    title: capture.title,
    author: capture.author || undefined,
    source: "x.com",
    publishedAt: capture.publishedAt,
    excerpt: text.slice(0, 280),
    imageUrl: document.body.querySelector("img")?.getAttribute("src") ?? undefined,
    bodyHtml,
    wordCount: text.split(/\s+/).length,
  };
}

import {
  buildPrintStylesheet,
  paginationStyles,
  printPreviewStyles,
} from "./magazine-print-styles";
import { printRuntime } from "./magazine-print-runtime";
import {
  cleanMarkdownText,
  htmlToMarkdown,
  isHtmlBody,
} from "@/lib/html-to-markdown";
import { renderEditorialGraphicHtml } from "../../shared/magazine-graphic-svg";
import {
  extractFallbackDeck,
  type MagazinePrintRole,
} from "../../shared/magazine-graphics";
import {
  type CuratedPrintEdition,
  calculatePrintImposition,
  curatePrintPieces,
  estimateReadingMinutes,
  extractPrintCitations,
  type PrintArtDirection,
  type PrintBinding,
  type PrintCitation,
  type PrintPieceInput,
} from "../../shared/magazine-print";
import { formatBriefParagraphs } from "../../shared/research-article";

export type PrintIssueInput = {
  issueNumber: number;
  title: string;
  dateLabel: string;
  artStyleSlug: string;
  artStyleName: string;
  coverInk: "light" | "dark";
  accentColor: string;
  coverUrl: string | null;
  coverAlt?: string;
  printLetter?: { title: string; body: string };
  openQuestions?: string[];
};

export type PrintDocumentOptions = PrintArtDirection & {
  part: "proof" | "interior" | "cover";
  binding: PrintBinding;
  bleed: boolean;
  cropMarks: boolean;
  notesPagesCount?: number;
  spineWidthMm?: number;
  roleOverrides?: Readonly<Record<string, MagazinePrintRole>>;
  digitalIssueUrl?: string;
  qrSvgMarkup?: string;
  paperTintPreview?: boolean;
  showFoldGuides?: boolean;
  spreadMode?: "spreads" | "single";
  previewZoom?: number;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeImageUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function renderInlinePrintMarkdown(raw: string): string {
  // Split out inline code spans first so formatting inside code stays literal.
  const segments = raw.split(/(`[^`]+`)/g);
  return segments
    .map((segment) => {
      if (
        segment.startsWith("`") &&
        segment.endsWith("`") &&
        segment.length >= 2
      ) {
        return `<code class="p-code">${escapeHtml(segment.slice(1, -1))}</code>`;
      }
      let out = escapeHtml(segment);
      // Superscript citation markers inserted by extractPrintCitations (`[^1]`).
      out = out.replace(
        /\[\^(\d+)\]/g,
        '<sup class="p-cite" aria-label="Source $1">$1</sup>',
      );
      // Bold + italic
      out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
      out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      out = out.replace(/(^|[\s([{"'“‘])\*([^*\n]+)\*/g, "$1<em>$2</em>");
      out = out.replace(/(^|[\s([{"'“‘])_([^_\n]+)_/g, "$1<em>$2</em>");
      return out;
    })
    .join("");
}

/**
 * Converts normalized print markdown (after citation extraction) into semantic print HTML,
 * weaving an optional pull quote into longer features for magazine pacing.
 */
export function renderPrintMarkdownToHtml(
  markdown: string,
  options?: { pullQuote?: string },
): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let paragraphLines: string[] = [];
  let listType: "ul" | "ol" | null = null;
  let listItems: string[] = [];
  let quoteLines: string[] = [];
  let inCodeFence = false;
  let codeLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join(" ").trim();
    paragraphLines = [];
    if (!text) return;
    const imgMatch = text.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    if (imgMatch) {
      const safe = safeImageUrl(imgMatch[2]);
      if (safe) {
        const alt = imgMatch[1].trim();
        blocks.push(
          `<figure class="p-inline-fig"><img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}" />${
            alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : ""
          }</figure>`,
        );
      }
      return;
    }
    blocks.push(`<p>${renderInlinePrintMarkdown(text)}</p>`);
  };

  const flushList = () => {
    if (!listType || listItems.length === 0) {
      listType = null;
      listItems = [];
      return;
    }
    const items = listItems
      .map((item) => `<li>${renderInlinePrintMarkdown(item)}</li>`)
      .join("");
    blocks.push(`<${listType}>${items}</${listType}>`);
    listType = null;
    listItems = [];
  };

  const flushQuote = () => {
    if (quoteLines.length === 0) return;
    const text = quoteLines.join(" ").trim();
    quoteLines = [];
    if (text) {
      blocks.push(
        `<blockquote><p>${renderInlinePrintMarkdown(text)}</p></blockquote>`,
      );
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      flushParagraph();
      flushList();
      flushQuote();
      if (inCodeFence) {
        blocks.push(
          `<pre class="p-pre"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`,
        );
        codeLines = [];
        inCodeFence = false;
      } else {
        inCodeFence = true;
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(rawLine);
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      flushList();
      flushQuote();
      continue;
    }

    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      flushParagraph();
      flushList();
      flushQuote();
      blocks.push('<hr class="p-rule" />');
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      flushQuote();
      const level = Math.min(4, Math.max(3, headingMatch[1].length + 1));
      blocks.push(
        `<h${level} class="p-subhead">${renderInlinePrintMarkdown(headingMatch[2].trim())}</h${level}>`,
      );
      continue;
    }

    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      quoteLines.push(quoteMatch[1]);
      continue;
    }
    flushQuote();

    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (listType === "ol") flushList();
      listType = "ul";
      listItems.push(ulMatch[1]);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (listType === "ul") flushList();
      listType = "ol";
      listItems.push(olMatch[1]);
      continue;
    }

    flushList();
    paragraphLines.push(trimmed);
  }

  flushParagraph();
  flushList();
  flushQuote();
  if (inCodeFence && codeLines.length > 0) {
    blocks.push(
      `<pre class="p-pre"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`,
    );
  }

  // Insert an editorial pull quote roughly 40% into substantial features.
  const cleanPull = options?.pullQuote?.trim();
  const paragraphIndices = blocks
    .map((block, index) => (block.startsWith("<p>") ? index : -1))
    .filter((index) => index >= 0);
  if (cleanPull && paragraphIndices.length >= 5) {
    const insertIdx =
      paragraphIndices[
        Math.min(
          paragraphIndices.length - 2,
          Math.max(2, Math.floor(paragraphIndices.length * 0.42)),
        )
      ];
    blocks.splice(
      insertIdx + 1,
      0,
      `<aside class="p-pullquote"><p>“${escapeHtml(cleanPull.replace(/^[“"]|[”"]$/g, ""))}”</p></aside>`,
    );
  }

  return blocks.join("\n");
}

function pieceRubricLabel(piece: PrintPieceInput): string {
  switch (piece.kind) {
    case "commissioned":
      return "Commissioned Essay";
    case "brief":
      return "Research Brief";
    case "bookmark":
      return "Selected Note";
    case "find":
      return "From Followed Sources";
    case "marginalia":
      return "Marginalia";
    default:
      return "Selected Reading";
  }
}

function renderCitationsHtml(citations: readonly PrintCitation[]): string {
  if (citations.length === 0) {
    return "";
  }
  const items = citations
    .map(
      (cite) =>
        `<li><span class="p-note-num">${cite.index}</span><span class="p-note-text"><strong>${escapeHtml(
          cite.label,
        )}</strong> <span class="p-note-host">${escapeHtml(cite.host)}</span></span></li>`,
    )
    .join("");
  return `<aside class="p-endnotes">
    <p class="p-endnotes-rubric">Notes &amp; Sources</p>
    <ol class="p-endnotes-list">${items}</ol>
  </aside>`;
}

function coverTitle(title: string): string {
  const words = title.trim().split(/\s+/);
  if (words.length < 2) return escapeHtml(title);
  const mid = Math.max(1, Math.floor(words.length / 2));
  return `<em>${escapeHtml(words.slice(0, mid).join(" "))}</em><strong>${escapeHtml(words.slice(mid).join(" "))}</strong>`;
}

function renderCoverArtMarkup(
  issue: PrintIssueInput,
  issueNumLabel: string,
): string {
  return `<figure class="p-cover-face" data-ink="${issue.coverInk}">
    ${issue.coverUrl ? `<img class="p-cover-img" src="${escapeHtml(issue.coverUrl)}" alt="${escapeHtml(issue.coverAlt || issue.title)}">` : ""}
    <figcaption class="p-cover-plate">
      <header><b>Queue</b><p>${escapeHtml(issueNumLabel)}<br>${escapeHtml(issue.dateLabel)}</p></header>
      <h1 data-fit>${coverTitle(issue.title)}</h1>
    </figcaption>
  </figure>`;
}

function renderBackCoverMarkup(
  issue: PrintIssueInput,
  issueNumLabel: string,
): string {
  return `<section class="p-backcover-face">
    ${issue.coverUrl ? `<figure><img src="${escapeHtml(issue.coverUrl)}" alt=""></figure>` : "<strong>Q</strong>"}
    <b>Queue</b>
    <p>${escapeHtml(issueNumLabel)} · ${escapeHtml(issue.title)}</p>
  </section>`;
}

function renderWeekendNotesPage(pageIndex: number): string {
  // Vector lines keep the same weight on every sheet. Chromium rasterizes a
  // repeating gradient at different offsets in the proof and interior PDFs.
  const rules = Array.from(
    { length: 19 },
    (_, i) => `M0 ${8 + i * 8.5}H122`,
  ).join(" ");
  return `<section class="p-notes-page" data-sheet="notes" data-notes-index="${pageIndex}">
    <h2 class="p-kicker">Weekend Notes</h2>
    <svg class="p-notes-ruled" viewBox="0 0 122 163" aria-hidden="true">
      <path d="${rules}" stroke="currentColor" stroke-width=".25" fill="none"/>
    </svg>
  </section>`;
}

function renderContents(
  issue: PrintIssueInput,
  edition: CuratedPrintEdition,
  { layouts }: PrintArtDirection,
) {
  function row(
    slug: string,
    title: string,
    subtitle?: string,
    art?: string | null,
  ) {
    return `<li class="p-toc-item">
      <a class="p-toc-link" href="#print-${escapeHtml(slug)}">
        ${art ? `<img src="${escapeHtml(art)}" alt="">` : ""}
        <strong class="p-toc-page">00</strong>
        <section><h3>${escapeHtml(title)}</h3>
        ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}</section>
      </a>
    </li>`;
  }
  const rows = edition.features.map((piece, i) =>
    row(
      piece.slug,
      piece.title,
      piece.byline || piece.sourceLabel || pieceRubricLabel(piece),
      i < 2 && layouts?.[piece._id] !== "type" ? piece.artUrl : null,
    ),
  );
  if (edition.dispatches.length)
    rows.push(row("dispatches", "Dispatches", "Short notes and finds"));
  if (edition.marginalia?.highlights?.length)
    rows.push(row("marginalia", "Marginalia", "Passages you saved"));
  rows.push(row("questions", "Weekend Notes"));
  return `<section class="p-contents">
    <p class="p-kicker">${escapeHtml(issue.title)}</p>
    <h2 class="p-section-title">In this issue</h2>
    <ol class="p-toc-list">${rows.join("")}</ol>
  </section>`;
}

function renderFeature(
  piece: PrintPieceInput,
  index: number,
  edition: CuratedPrintEdition,
  options: PrintDocumentOptions,
) {
  const normalized = isHtmlBody(piece.bodyHtml)
    ? htmlToMarkdown(piece.bodyHtml)
    : cleanMarkdownText(piece.bodyHtml);
  const formatted =
    piece.kind === "brief" || piece.kind === "commissioned"
      ? formatBriefParagraphs(normalized)
      : normalized;
  const { bodyMarkdown, citations } = extractPrintCitations(formatted);
  const quote = piece.pullQuote?.trim();
  const body = renderPrintMarkdownToHtml(bodyMarkdown, {
    pullQuote:
      quote &&
      quote.length < 260 &&
      formatted.replace(/[*_]/g, "").includes(quote)
        ? quote
        : undefined,
  });
  const title = escapeHtml(piece.title);
  const meta = [piece.byline, piece.sourceLabel].filter(Boolean).join(" · ");
  const highlight = edition.marginalia?.highlights?.find(
    (highlight) =>
      highlight.articleTitle === piece.title &&
      (highlight.note || highlight.quote).length <= 180,
  );
  const note = highlight?.note || highlight?.quote;
  const layout = options.layouts?.[piece._id] ?? "auto";
  const poster =
    piece.title.length <= 24 && piece.title.split(/\s+/).length <= 4;
  return `<article id="print-${escapeHtml(piece.slug)}" class="p-feature" data-layout="${escapeHtml(layout)}"
      data-index="${index}" data-poster="${poster}">
    ${
      piece.artUrl && layout !== "type"
        ? `<figure class="p-plate-page" data-sheet="plate">
      <img class="p-plate-img" src="${escapeHtml(piece.artUrl)}" alt="${escapeHtml(piece.artAlt || piece.title)}">
    </figure>`
        : ""
    }
    <header class="p-piece-head">
      <p class="p-kicker">${escapeHtml(pieceRubricLabel(piece))}</p>
      <h2 class="p-piece-title"${piece.title.length > 68 ? " data-long" : ""}>${title}</h2>
      ${piece.printDeck ? `<p class="p-piece-deck">${escapeHtml(piece.printDeck)}</p>` : ""}
      ${meta ? `<p class="p-piece-meta">${escapeHtml(meta)}</p>` : ""}
    </header>
    ${note ? `<aside class="p-reader-note"><b class="p-kicker">${highlight?.note ? "Your note" : "You highlighted"}</b>${escapeHtml(note)}</aside>` : ""}
    <section class="p-prose">${body}</section>
    ${piece.graphic ? renderEditorialGraphicHtml(piece.graphic) : ""}
    ${renderCitationsHtml(citations)}
  </article>`;
}

function renderOpening(issue: PrintIssueInput, lead?: PrintPieceInput) {
  const letter = issue.printLetter;
  const title = letter?.title || issue.openQuestions?.[0] || issue.title;
  const excerpt =
    lead?.bodyHtml.trim() && extractFallbackDeck(lead.bodyHtml, lead.title);
  const text = letter?.body || excerpt || issue.dateLabel;
  const credit = letter
    ? "Queue Editorial"
    : excerpt && lead
      ? [lead.title, lead.byline || lead.sourceLabel]
          .filter(Boolean)
          .join(" · ")
      : "";
  return `<section data-sheet="inside" class="p-opening">
    <p class="p-kicker">Queue · ${letter ? "A letter" : excerpt ? "From the lead story" : "Opening"}</p>
    <h2 data-fit>${coverTitle(title)}</h2>
    <section class="p-letter" data-fit>
      ${text
        .trim()
        .split(/\n+/)
        .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
        .join("")}
      ${credit ? `<footer>${escapeHtml(credit)}</footer>` : ""}
    </section>
    ${issue.coverUrl ? `<figure><img src="${escapeHtml(issue.coverUrl)}" alt=""></figure>` : ""}
  </section>`;
}

export function buildPrintBodyHtml(
  issue: PrintIssueInput,
  pieces: readonly PrintPieceInput[],
  options: PrintDocumentOptions,
): string {
  const issueNumLabel = `Issue ${String(issue.issueNumber).padStart(2, "0")}`;
  if (options.part === "cover") {
    return `<main class="p-cover-wrap" data-binding="${options.binding}">
      <section class="p-cover-wrap-back">${renderBackCoverMarkup(issue, issueNumLabel)}</section>
      <section class="p-cover-wrap-spine"><b>Queue · ${escapeHtml(issueNumLabel)} · ${escapeHtml(issue.title)}</b></section>
      <section class="p-cover-wrap-front">${renderCoverArtMarkup(issue, issueNumLabel)}</section>
    </main>`;
  }
  const curated = curatePrintPieces(
    pieces,
    options.roleOverrides,
    options.leadId,
  );
  const sections: string[] = [];
  if (options.part === "proof") {
    sections.push(
      `<section data-sheet="front">${renderCoverArtMarkup(issue, issueNumLabel)}</section>`,
      renderOpening(issue, curated.features[0]),
    );
  }
  sections.push(renderContents(issue, curated, options));
  curated.features.forEach((piece, i) =>
    sections.push(renderFeature(piece, i, curated, options)),
  );

  if (curated.dispatches.length > 0) {
    const dispatchItems = curated.dispatches
      .map((piece) => {
        const deck =
          piece.printDeck || extractFallbackDeck(piece.bodyHtml, piece.title);
        const meta = [
          piece.byline,
          piece.sourceLabel,
          `${estimateReadingMinutes(piece.wordCount)} min in digital`,
        ]
          .filter(Boolean)
          .join(" · ");
        return `<li class="p-dispatch-card">
          <h3 class="p-dispatch-head">${escapeHtml(piece.title)}</h3>
          ${meta ? `<p class="p-dispatch-meta">${escapeHtml(meta)}</p>` : ""}
          <p class="p-dispatch-deck">${escapeHtml(deck)}</p>
        </li>`;
      })
      .join("");

    sections.push(`<section id="print-dispatches" class="p-dispatches">
        <header class="p-section-opener">
        <p class="p-kicker">Dispatches</p>
        <h2 class="p-section-title">Short reads</h2>
        <p class="p-section-intro">Read the full pieces in your digital edition.</p>
      </header>
      <ol class="p-dispatch-list">${dispatchItems}</ol>
    </section>`);
  }

  if (curated.marginalia && (curated.marginalia.highlights?.length ?? 0) > 0) {
    const highlights = curated.marginalia.highlights!;
    const keep = highlights.find(
      (item) =>
        item.quote.length < 310 &&
        (item.note?.length ?? 0) < 140 &&
        item.articleTitle.length < 130,
    );
    const items = highlights
      .filter((item) => item !== keep)
      .map(
        (
          item,
        ) => `<li class="p-marg-item"${item.quote.length + (item.note?.length ?? 0) > 500 ? " data-long" : ""}>
          <blockquote class="p-marg-quote">“${escapeHtml(item.quote)}”</blockquote>
          ${item.note ? `<p class="p-marg-note">${escapeHtml(item.note)}</p>` : ""}
          <p class="p-marg-source">${escapeHtml(item.articleTitle)}${
            item.source ? ` · ${escapeHtml(item.source)}` : ""
          }</p>
        </li>`,
      )
      .join("");

    if (items)
      sections.push(`<section id="print-marginalia" class="p-marginalia">
        <header class="p-section-opener">
        <p class="p-kicker">Marginalia</p>
        <h2 class="p-section-title">Passages Worth Keeping</h2>
      </header>
      <ol class="p-marg-list">${items}</ol>
    </section>`);
    if (keep)
      sections.push(`<section ${items ? "" : 'id="print-marginalia"'} class="p-keep" data-sheet="highlight" data-left>
      <p class="p-kicker">A passage you saved</p>
      <blockquote data-fit>“${escapeHtml(keep.quote)}”</blockquote>
      <footer>${keep.note ? `<p>${escapeHtml(keep.note)}</p>` : ""}${escapeHtml(keep.articleTitle)}${keep.source ? " · " + escapeHtml(keep.source) : ""}</footer>
    </section>`);
  }

  const questions =
    issue.openQuestions && issue.openQuestions.length > 0
      ? issue.openQuestions
      : [
          "Which argument in this issue changed how you frame a problem you care about?",
          "What single thread here deserves a slower follow-up before next month?",
        ];
  const questionItems = questions
    .map(
      (q, idx) => `<li class="p-question-item">
        <p class="p-question-num">0${idx + 1}</p>
        <p class="p-question-text">${escapeHtml(q)}</p>
        <section class="p-question-lines" aria-hidden="true">
          ${'<span class="p-note-line"></span>'.repeat(questions.length === 1 ? 12 : 3)}
        </section>
      </li>`,
    )
    .join("");

  sections.push(`<section id="print-questions" class="p-questions-page">
    <header class="p-section-opener">
      <p class="p-kicker">Closing</p>
      <h2 class="p-section-title">Weekend Notes</h2>
    </header>
    <ol class="p-question-list">${questionItems}</ol>
  </section>`);

  const extraNotes = Math.max(0, options.notesPagesCount ?? 0);
  for (let i = 0; i < extraNotes; i += 1) {
    sections.push(renderWeekendNotesPage(i + 1));
  }

  const totalHighlights = curated.marginalia?.highlights?.length ?? 0;
  const qrBlock =
    options.qrSvgMarkup && options.digitalIssueUrl
      ? `<section class="p-colophon-qr-row">
          <span class="p-colophon-qr" aria-label="QR code to live Digital Edition">${options.qrSvgMarkup}</span>
          <p class="p-colophon-qr-caption">
            Scan to open the live Digital Edition with clickable citations, full dispatches, and interactive highlighting.
            <span class="p-colophon-qr-url">${escapeHtml(options.digitalIssueUrl)}</span>
          </p>
        </section>`
      : "";

  sections.push(`<section class="p-colophon-page">
    <section class="p-colophon-box">
      <p class="p-kicker">Colophon</p>
      <h2 class="p-colophon-wordmark">Queue · ${escapeHtml(issueNumLabel)}</h2>
      <p class="p-colophon-copy">
        “${escapeHtml(issue.title)}” · Assembled ${escapeHtml(issue.dateLabel)} from ${
          curated.features.length
        } print features${
          curated.dispatches.length > 0
            ? `, ${curated.dispatches.length} dispatches`
            : ""
        }${totalHighlights > 0 ? `, and ${totalHighlights} highlights` : ""}.
        Typeset in Source Serif 4, Figtree, and Geist Mono for A5 Digest (148 × 210 mm${
          options.bleed ? ", 3 mm bleed" : ""
        }). Art direction: ${escapeHtml(issue.artStyleName)}.
      </p>
      ${qrBlock}
    </section>
  </section>`);

  if (options.part === "proof") {
    sections.push(
      `<section class="p-inside-back" data-sheet="endpaper">${issue.coverUrl ? `<img src="${escapeHtml(issue.coverUrl)}" alt="">` : "Q"}</section>`,
      `<section data-sheet="back">${renderBackCoverMarkup(issue, issueNumLabel)}</section>`,
    );
  }

  return sections.join("");
}

/**
 * The studio and export run the same pagination pass. Keep the screen transform
 * off the measurement tree, including while Paged.js is observing its wrappers.
 */
export function buildStandalonePrintHtmlDocument(
  issue: PrintIssueInput,
  pieces: readonly PrintPieceInput[],
  options: PrintDocumentOptions,
  runtime?: {
    pagedJsUrl?: string;
    pagedJsSource?: string;
    screenPreview?: boolean;
    fontCss?: string;
  },
): string {
  const styles = buildPrintStylesheet(issue, options);
  const body = buildPrintBodyHtml(issue, pieces, options);
  const isCover = options.part === "cover";
  const paged = !isCover && (runtime?.pagedJsUrl || runtime?.pagedJsSource);
  const script = runtime?.pagedJsUrl
    ? `<script src="${escapeHtml(runtime.pagedJsUrl)}"></script>`
    : `<script>${runtime?.pagedJsSource ?? ""}</script>`;
  const screen = runtime?.screenPreview ? printPreviewStyles(options) : "";
  const number = String(issue.issueNumber).padStart(2, "0");
  const mode = paged ? options.part : "cover";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Queue · Issue ${number} (${options.part})</title>
  <style data-pagedjs-ignore>${runtime?.fontCss ?? ""}
    ${screen}
    ${paged ? styles.replace(paginationStyles(options), "") : styles}
  </style>
  <script type="text/plain" id="queue-print-css">${paginationStyles(options)}</script>
</head>
<body data-part="${mode}" data-issue="${number}">
  <section id="queue-print-host"></section>
  <template id="queue-print-source">${body}</template>
  <template id="queue-note">${renderWeekendNotesPage(0)}</template>
  ${paged ? script : ""}
  <script>${printRuntime}</script>
</body>
</html>`;
}

export { buildPrintStylesheet, calculatePrintImposition };

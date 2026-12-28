export type ResearchCitation = {
  url: string;
  title?: string;
};

export type ResearchArticle = {
  title: string;
  body: string;
  excerpt: string;
  wordCount: number;
};

export type BriefProvenanceSource = {
  articleId: string;
  title: string;
  url?: string;
  source?: string;
};

export type BriefProvenance = {
  subject: string;
  supportArticles: BriefProvenanceSource[];
};

type Section = { heading: string; text: string };

/** Validate and clean an HTTP(S) citation URL, rejecting unsafe or malformed URLs. */
export function normalizeCitationUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\s<>]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

/** Exa deep search output: `{ title, lede?, sections: [{ heading?, paragraphs | text }] }`. */
export function articleFromResearch(args: {
  content: unknown;
  citations: ResearchCitation[];
}): ResearchArticle | null {
  const record = asRecord(args.content);
  if (!record) {
    return null;
  }
  const title =
    typeof record.title === "string"
      ? record.title.replace(/^#+\s*/, "").replace(/\s+/g, " ").trim()
      : "";
  const lede = readLede(record.lede);
  const sections = readSections(record.sections);
  const sources = uniqueSources(args.citations);
  if (!title || (!lede && sections.length === 0) || sources.length === 0) {
    return null;
  }
  const parts: string[] = [];
  if (lede) {
    parts.push(lede);
  }
  for (const section of sections) {
    parts.push(
      section.heading
        ? `## ${section.heading}\n\n${section.text}`
        : section.text,
    );
  }
  const prose = parts.join("\n\n");
  const openingText = lede || sections[0]?.text || "";
  return {
    title: title.slice(0, 180),
    body: withSources(prose, sources),
    excerpt: plainText(openingText).slice(0, 240),
    wordCount: plainText(prose).split(" ").filter(Boolean).length,
  };
}

function asRecord(content: unknown): Record<string, unknown> | null {
  if (typeof content === "string") {
    try {
      return asRecord(JSON.parse(content) as unknown);
    } catch {
      return null;
    }
  }
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    return null;
  }
  return content as Record<string, unknown>;
}

function readLede(value: unknown): string {
  if (Array.isArray(value)) {
    return readSectionBody(value, undefined, "");
  }
  if (typeof value === "string") {
    return readSectionBody(undefined, value, "");
  }
  return "";
}

function readSections(value: unknown): Section[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") {
      return [];
    }
    const { heading, paragraphs, text } = item as Record<string, unknown>;
    const cleanHeading =
      typeof heading === "string"
        ? heading.replace(/^#+\s*/, "").replace(/\s+/g, " ").trim()
        : "";
    const body = readSectionBody(paragraphs, text, cleanHeading);
    if (!body) {
      return [];
    }
    return [
      {
        heading: cleanHeading,
        text: body,
      },
    ];
  });
}

function readSectionBody(
  paragraphs: unknown,
  text: unknown,
  heading: string,
): string {
  if (Array.isArray(paragraphs)) {
    const cleaned: string[] = [];
    for (const entry of paragraphs) {
      if (typeof entry !== "string") {
        continue;
      }
      let normalized = entry.replace(/\r\n/g, "\n").trim();
      if (cleaned.length === 0) {
        normalized = stripDuplicateHeading(normalized, heading);
      }
      if (!normalized) {
        continue;
      }
      const formatted = formatBriefParagraphs(linkBareUrls(normalized));
      if (formatted) {
        cleaned.push(formatted);
      }
    }
    if (cleaned.length > 0) {
      return cleaned.join("\n\n");
    }
  }

  if (typeof text === "string") {
    const rawBody = stripDuplicateHeading(
      text.replace(/\r\n/g, "\n").trim(),
      heading,
    );
    return rawBody ? formatBriefParagraphs(linkBareUrls(rawBody)) : "";
  }

  return "";
}

function stripDuplicateHeading(body: string, heading: string): string {
  if (!heading) {
    return body;
  }
  const match = /^#{1,6}\s+([^\n]+)\n+([\s\S]+)$/.exec(body);
  if (!match) {
    return body;
  }
  const firstHeading = match[1].replace(/\s+/g, " ").trim();
  if (firstHeading.toLowerCase() !== heading.toLowerCase()) {
    return body;
  }
  return match[2].trim();
}

/** Deep search sometimes cites as `((https://…))` instead of a markdown link. */
function linkBareUrls(text: string): string {
  return text
    .replace(/\(\((https?:\/\/[^\s()]+)\)\)/g, (match, rawUrl: string) =>
      formatBareCitation(match, rawUrl),
    )
    .replace(/(?<!\])\((https?:\/\/[^\s()]+)\)/g, (match, rawUrl: string) =>
      formatBareCitation(match, rawUrl),
    );
}

function formatBareCitation(original: string, rawUrl: string): string {
  const trailingMatch = /([.,;:!?]+)$/.exec(rawUrl);
  const trailing = trailingMatch ? trailingMatch[1] : "";
  const candidate = trailing ? rawUrl.slice(0, -trailing.length) : rawUrl;
  const url = normalizeCitationUrl(candidate);
  if (!url) {
    return original;
  }
  return `([${hostLabel(url)}](${markdownHref(url)})${trailing})`;
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

function uniqueSources(citations: ResearchCitation[]): ResearchCitation[] {
  const byKey = new Map<string, ResearchCitation>();
  const sources: ResearchCitation[] = [];
  for (const citation of citations) {
    const url = normalizeCitationUrl(citation.url);
    if (!url) {
      continue;
    }
    const key = canonicalCitationKey(url);
    const title = citation.title?.replace(/\s+/g, " ").trim() || undefined;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.title && title) {
        existing.title = title;
      }
      continue;
    }
    const entry: ResearchCitation = title ? { url, title } : { url };
    byKey.set(key, entry);
    sources.push(entry);
  }
  return sources;
}

function canonicalCitationKey(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  return `${parsed.origin.toLowerCase()}${parsed.pathname}${parsed.search}`;
}

function markdownHref(url: string): string {
  return url.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function withSources(body: string, sources: ResearchCitation[]): string {
  const lines = sources.map((source) => {
    const rawLabel = source.title?.replace(/\s+/g, " ").trim() || source.url;
    const label = rawLabel.replace(/[[\]]/g, "").trim() || source.url;
    return `- [${label}](${markdownHref(source.url)})`;
  });
  return `${body}\n\n## Sources\n\n${lines.join("\n")}`;
}

function plainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const ABBREVIATIONS = new Set([
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "st",
  "vs",
  "etc",
  "cf",
  "al",
  "fig",
  "no",
  "inc",
  "corp",
  "ltd",
  "co",
  "dept",
  "gov",
  "sen",
  "rep",
  "gen",
  "col",
  "lt",
  "sgt",
  "jan",
  "feb",
  "mar",
  "apr",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  "est",
  "vol",
  "rev",
  "ed",
  "approx",
  "e.g",
  "i.e",
  "u.s",
  "u.k",
  "e.u",
  "u.n",
  "a.m",
  "p.m",
  "ph.d",
]);

const TRANSITION_START_RE =
  /^(?:(?:however|yet|still|meanwhile|instead|rather|conversely|nevertheless|nonetheless|crucially|notably|importantly|significantly|specifically|separately|similarly|equally|ultimately|eventually|consequently|accordingly|otherwise|fortunately|unfortunately|ironically|surprisingly|tellingly|historically|initially|previously|recently|today|now)\b|(?:by contrast|in contrast|on the other hand|at the same time|in practice|in reality|in turn|in addition|in response|in short|for example|for instance|for now|even so|even then|more recently|since then|over the past|in recent|going forward|looking ahead|as a result|beyond that|alongside this|part of the|one reason|another reason|the catch|the problem|the challenge|the risk|the trade-off|the tradeoff|the flip side|the broader|the deeper|the main|the central|the core|the sharpest|the biggest|the open question|what remains|what makes|what changed)\b|(?:critics|skeptics|opponents|detractors|proponents|supporters|advocates|defenders|researchers|analysts|engineers|practitioners|regulators|investors|economists|authors|builders|operators)\b)/i;

const CONTINUATION_START_RE =
  /^(?:it|its|they|their|them|he|his|him|she|her|this is|this was|this has|this means|that is|that was|that has|that means|these are|those are|such|which|and|but|so|or|nor)\b/i;

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const HEADING_RE = /^\s*#{1,6}\s/;
const SOURCES_HEADING_RE = /^\s*#{1,6}\s+sources\s*$/i;
const LIST_LINE_RE = /^\s*(?:[-*+]\s|\d+[.)]\s)/;
const BLOCKQUOTE_RE = /^\s*>/;
const TABLE_LINE_RE = /^\s*\|/;
const HR_RE = /^\s*(?:[-*_]\s*){3,}$/;
const IMAGE_LINE_RE = /^\s*!\[/;
const SENTENCE_END_LINE_RE =
  /[.!?]["'”’)\]*_]*(?:\s+\([^)]*\]\([^)]+\)[^)]*\))*$/;
const NEW_SENTENCE_LINE_RE = /^["'“‘(*_[]*[\p{Lu}\d]/u;

/**
 * Splits dense prose blocks inside a research brief into logical paragraphs
 * while preserving headings, lists, blockquotes, tables, code fences, and Sources.
 */
export function formatBriefParagraphs(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return "";
  }

  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let proseLines: string[] = [];
  let verbatimLines: string[] = [];
  let fenceChar: "`" | "~" | null = null;
  let fenceLength = 0;

  const flushProse = () => {
    if (proseLines.length === 0) {
      return;
    }
    const groups: string[][] = [];
    for (const rawLine of proseLines) {
      const line = rawLine.trim();
      if (!line) {
        continue;
      }
      const current = groups[groups.length - 1];
      if (
        current &&
        SENTENCE_END_LINE_RE.test(current[current.length - 1]) &&
        NEW_SENTENCE_LINE_RE.test(line)
      ) {
        groups.push([line]);
      } else if (current) {
        current.push(line);
      } else {
        groups.push([line]);
      }
    }
    for (const group of groups) {
      const paragraph = group.join(" ");
      blocks.push(...splitDenseParagraph(paragraph));
    }
    proseLines = [];
  };

  const flushVerbatim = () => {
    if (verbatimLines.length === 0) {
      return;
    }
    blocks.push(verbatimLines.join("\n"));
    verbatimLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (fenceChar) {
      verbatimLines.push(line);
      const closeMatch = FENCE_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLength &&
        line.trim().length === closeMatch[1].length
      ) {
        fenceChar = null;
        fenceLength = 0;
        flushVerbatim();
      }
      continue;
    }

    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      flushProse();
      flushVerbatim();
      fenceChar = fenceMatch[1][0] as "`" | "~";
      fenceLength = fenceMatch[1].length;
      verbatimLines.push(line);
      continue;
    }

    if (!line.trim()) {
      flushProse();
      flushVerbatim();
      continue;
    }

    if (SOURCES_HEADING_RE.test(line)) {
      flushProse();
      flushVerbatim();
      const tail = lines.slice(i).join("\n").trim();
      if (tail) {
        blocks.push(tail);
      }
      return blocks.join("\n\n");
    }

    if (HEADING_RE.test(line) || HR_RE.test(line) || IMAGE_LINE_RE.test(line)) {
      flushProse();
      flushVerbatim();
      blocks.push(line.trim());
      continue;
    }

    if (
      LIST_LINE_RE.test(line) ||
      BLOCKQUOTE_RE.test(line) ||
      TABLE_LINE_RE.test(line) ||
      (verbatimLines.length > 0 && /^\s{2,}\S/.test(line))
    ) {
      flushProse();
      verbatimLines.push(line);
      continue;
    }

    flushVerbatim();
    proseLines.push(line);
  }

  flushProse();
  flushVerbatim();
  return blocks.join("\n\n");
}

function splitDenseParagraph(paragraph: string): string[] {
  const clean = paragraph.replace(/[ \t]+/g, " ").trim();
  if (!clean) {
    return [];
  }

  const sentences = splitIntoSentences(clean);
  if (sentences.length <= 1) {
    return [clean];
  }

  const wordCounts = sentences.map((sentence) => countPlainWords(sentence));
  const totalWords = wordCounts.reduce((sum, count) => sum + count, 0);

  if (totalWords <= 90) {
    return [clean];
  }
  if (sentences.length <= 3 && totalWords <= 130) {
    return [clean];
  }

  const n = sentences.length;
  const prefixWords = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i += 1) {
    prefixWords[i + 1] = prefixWords[i] + wordCounts[i];
  }

  const boundaryCosts = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    boundaryCosts[i] = sentenceBreakCost(sentences[i]);
  }

  const dp = new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
  const prev = new Array<number>(n + 1).fill(-1);
  dp[0] = 0;

  for (let end = 1; end <= n; end += 1) {
    for (let start = 0; start < end; start += 1) {
      const words = prefixWords[end] - prefixWords[start];
      const count = end - start;
      let cost = ((words - 72) ** 2) * 0.015;
      if (words < 35) {
        cost += ((35 - words) ** 2) * 0.12;
      } else if (words > 95) {
        cost += ((words - 95) ** 2) * 0.14;
      }
      if (count === 1) {
        if (words < 50) {
          cost += 140;
        } else if (words < 70) {
          cost += 35;
        }
      } else if (count > 4) {
        cost += (count - 4) * 28;
      }
      if (start > 0) {
        cost += boundaryCosts[start];
      }

      const candidate = dp[start] + cost;
      if (candidate < dp[end]) {
        dp[end] = candidate;
        prev[end] = start;
      }
    }
  }

  const groups: string[] = [];
  let cursor = n;
  while (cursor > 0) {
    const start = prev[cursor];
    if (start < 0) {
      return [clean];
    }
    groups.push(sentences.slice(start, cursor).join(" "));
    cursor = start;
  }
  groups.reverse();
  return groups;
}

function sentenceBreakCost(sentence: string): number {
  const lead = sentence
    .replace(/^[\s"'“‘(*_[]+/, "")
    .replace(/^([^\]]+)\]\([^)]+\)/, "$1")
    .trim();
  if (!lead) {
    return 0;
  }
  if (TRANSITION_START_RE.test(lead)) {
    return -30;
  }
  if (CONTINUATION_START_RE.test(lead)) {
    return 22;
  }
  return 0;
}

function countPlainWords(markdown: string): number {
  const text = plainText(markdown);
  return text ? text.split(" ").filter(Boolean).length : 0;
}

function splitIntoSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let i = 0;
  let parenDepth = 0;

  while (i < text.length) {
    const ch = text[i];

    // Skip inline code spans verbatim.
    if (ch === "`") {
      let tickEnd = i;
      while (tickEnd < text.length && text[tickEnd] === "`") {
        tickEnd += 1;
      }
      const ticks = text.slice(i, tickEnd);
      const close = text.indexOf(ticks, tickEnd);
      if (close !== -1) {
        i = close + ticks.length;
        continue;
      }
      i = tickEnd;
      continue;
    }

    // Skip markdown links `[label](url)` (and images `![alt](url)`) as atomic units.
    if (ch === "[" || (ch === "!" && text[i + 1] === "[")) {
      const linkEnd = consumeMarkdownLink(text, ch === "!" ? i + 1 : i);
      if (linkEnd !== -1) {
        i = linkEnd;
        continue;
      }
    }

    if (ch === "(") {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      i += 1;
      continue;
    }

    if (parenDepth === 0 && (ch === "." || ch === "!" || ch === "?")) {
      let punctEnd = i + 1;
      while (
        punctEnd < text.length &&
        (text[punctEnd] === "." ||
          text[punctEnd] === "!" ||
          text[punctEnd] === "?")
      ) {
        punctEnd += 1;
      }
      const punct = text.slice(i, punctEnd);

      // Consume immediate closing quotes, brackets, or emphasis markers.
      let end = punctEnd;
      while (end < text.length && /["'”’)\]*_]/.test(text[end])) {
        end += 1;
      }

      // A sentence boundary must be followed by whitespace (guards decimals, domains, versions).
      if (end < text.length && /\s/.test(text[end])) {
        const isSinglePeriod = punct === ".";
        if (isSinglePeriod && isAbbreviationBefore(text, i)) {
          i = end;
          continue;
        }

        // Attach trailing citations like ` ([Source](https://...))` to this sentence.
        const afterTrailingCitation = consumeTrailingCitations(text, end);
        if (afterTrailingCitation > end) {
          end = afterTrailingCitation;
        }

        let nextStart = end;
        while (nextStart < text.length && /\s/.test(text[nextStart])) {
          nextStart += 1;
        }

        if (
          nextStart < text.length &&
          looksLikeSentenceStart(text, nextStart, punct.length > 1)
        ) {
          const piece = text.slice(start, end).trim();
          if (piece) {
            sentences.push(piece);
          }
          start = nextStart;
          i = nextStart;
          continue;
        }
      }
      i = end;
      continue;
    }

    i += 1;
  }

  const tail = text.slice(start).trim();
  if (tail) {
    sentences.push(tail);
  }
  return sentences;
}

function consumeMarkdownLink(text: string, openBracket: number): number {
  let depth = 0;
  let i = openBracket;
  while (i < text.length) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text[i] === "[") {
      depth += 1;
    } else if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) {
        break;
      }
    }
    i += 1;
  }
  if (i >= text.length || text[i] !== "]" || text[i + 1] !== "(") {
    return -1;
  }
  let pDepth = 0;
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === "\\") {
      j += 2;
      continue;
    }
    if (text[j] === "(") {
      pDepth += 1;
    } else if (text[j] === ")") {
      pDepth -= 1;
      if (pDepth === 0) {
        return j + 1;
      }
    }
    j += 1;
  }
  return -1;
}

function consumeTrailingCitations(text: string, from: number): number {
  let cursor = from;
  while (cursor < text.length) {
    let ws = cursor;
    while (ws < text.length && /\s/.test(text[ws])) {
      ws += 1;
    }
    if (ws === cursor || ws >= text.length) {
      break;
    }
    if (text[ws] === "(") {
      const parenEnd = consumeParentheticalCitation(text, ws);
      if (parenEnd !== -1) {
        cursor = parenEnd;
        continue;
      }
    }
    if (text[ws] === "[") {
      const linkEnd = consumeMarkdownLink(text, ws);
      if (linkEnd !== -1) {
        let after = linkEnd;
        while (after < text.length && /\s/.test(text[after])) {
          after += 1;
        }
        // Only treat a bare link after sentence punctuation as a trailing citation
        // when it terminates the paragraph (otherwise it likely starts the next sentence).
        if (after >= text.length) {
          cursor = linkEnd;
          continue;
        }
      }
    }
    break;
  }
  return cursor;
}

function consumeParentheticalCitation(text: string, openParen: number): number {
  let depth = 0;
  let i = openParen;
  let hasLink = false;
  while (i < text.length) {
    if (text[i] === "[") {
      const linkEnd = consumeMarkdownLink(text, i);
      if (linkEnd !== -1) {
        hasLink = true;
        i = linkEnd;
        continue;
      }
    }
    if (text[i] === "(") {
      depth += 1;
    } else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) {
        return hasLink ? i + 1 : -1;
      }
    }
    i += 1;
  }
  return -1;
}

function isAbbreviationBefore(text: string, periodIndex: number): boolean {
  const before = text.slice(Math.max(0, periodIndex - 24), periodIndex);
  const tokenMatch = /([A-Za-z][A-Za-z.]*)$/.exec(before);
  if (!tokenMatch) {
    return false;
  }
  const token = tokenMatch[1];
  // Single-letter initial (e.g., "J. R. R. Tolkien") or dotted acronym ("U.S.", "Ph.D.").
  if (token.length === 1) {
    const startOfToken = periodIndex - token.length;
    if (startOfToken === 0 || /[\s(["'“‘]/.test(text[startOfToken - 1])) {
      return true;
    }
  }
  if (/^(?:[A-Za-z]\.)+[A-Za-z]$/.test(token)) {
    return true;
  }
  return ABBREVIATIONS.has(token.toLowerCase());
}

function looksLikeSentenceStart(
  text: string,
  index: number,
  afterMultiPunct: boolean,
): boolean {
  let cursor = index;
  while (cursor < text.length && /["'“‘(*_]/.test(text[cursor])) {
    cursor += 1;
  }
  if (cursor >= text.length) {
    return false;
  }
  if (text[cursor] === "[") {
    const linkEnd = consumeMarkdownLink(text, cursor);
    if (linkEnd !== -1) {
      const inner = text.slice(cursor + 1, linkEnd).replace(/^[*_"“'‘]+/, "");
      return /^[\p{Lu}\d]/u.test(inner);
    }
  }
  const ch = text[cursor];
  if (afterMultiPunct) {
    return /^\p{Lu}/u.test(ch);
  }
  return /^[\p{Lu}\d]/u.test(ch);
}

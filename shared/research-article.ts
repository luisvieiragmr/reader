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

/** Exa deep search output: `{ title, sections: [{ heading, text }] }`. */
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
  const sections = readSections(record.sections);
  const sources = uniqueSources(args.citations);
  if (!title || sections.length === 0 || sources.length === 0) {
    return null;
  }
  const prose = sections
    .map((section) =>
      section.heading
        ? `## ${section.heading}\n\n${section.text}`
        : section.text,
    )
    .join("\n\n");
  return {
    title: title.slice(0, 180),
    body: withSources(prose, sources),
    excerpt: plainText(sections[0].text).slice(0, 240),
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

function readSections(value: unknown): Section[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") {
      return [];
    }
    const { heading, text } = item as Record<string, unknown>;
    const cleanHeading =
      typeof heading === "string"
        ? heading.replace(/^#+\s*/, "").replace(/\s+/g, " ").trim()
        : "";
    const rawBody =
      typeof text === "string"
        ? stripDuplicateHeading(text.replace(/\r\n/g, "\n").trim(), cleanHeading)
        : "";
    const body = rawBody ? linkBareUrls(rawBody) : "";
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

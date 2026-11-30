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

type Section = { heading: string; text: string };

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
    const body = typeof text === "string" ? linkBareUrls(text.trim()) : "";
    if (!body) {
      return [];
    }
    return [
      {
        heading:
          typeof heading === "string"
            ? heading.replace(/^#+\s*/, "").replace(/\s+/g, " ").trim()
            : "",
        text: body,
      },
    ];
  });
}

/** Deep search sometimes cites as `((https://…))` instead of a markdown link. */
function linkBareUrls(text: string): string {
  return text
    .replace(/\(\((https?:\/\/[^\s()]+)\)\)/g, (_match, url: string) =>
      `([${hostLabel(url)}](${url}))`,
    )
    .replace(/(?<!\])\((https?:\/\/[^\s()]+)\)/g, (_match, url: string) =>
      `([${hostLabel(url)}](${url}))`,
    );
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

function uniqueSources(citations: ResearchCitation[]): ResearchCitation[] {
  const seen = new Set<string>();
  const sources: ResearchCitation[] = [];
  for (const citation of citations) {
    if (!/^https?:\/\//i.test(citation.url) || seen.has(citation.url)) {
      continue;
    }
    seen.add(citation.url);
    sources.push(citation);
  }
  return sources;
}

function withSources(body: string, sources: ResearchCitation[]): string {
  const lines = sources.map((source) => {
    const label = source.title?.replace(/\s+/g, " ").trim() || source.url;
    return `- [${label.replace(/[[\]]/g, "")}](${source.url})`;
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

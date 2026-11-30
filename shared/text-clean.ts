const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
};

const ENTITY_PATTERN = /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g;
const ZERO_WIDTH_PATTERN = /\u2060/g;
const LEADING_BULLET_PATTERN = /(?:^|\n)\s*(?:[*\-•+]\s+)+/g;

function decodeCodePoint(value: number): string | null {
  if (!Number.isInteger(value) || value < 0 || value > 0x10ffff) {
    return null;
  }
  if (value >= 0xd800 && value <= 0xdfff) {
    return null;
  }
  if (value === 0x00a0) {
    return " ";
  }
  return String.fromCodePoint(value);
}

export function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) {
    return input;
  }
  return input.replace(
    ENTITY_PATTERN,
    (match, decimal?: string, hex?: string, named?: string) => {
      if (decimal !== undefined) {
        return decodeCodePoint(Number.parseInt(decimal, 10)) ?? match;
      }
      if (hex !== undefined) {
        return decodeCodePoint(Number.parseInt(hex, 16)) ?? match;
      }
      if (named !== undefined) {
        return NAMED_ENTITIES[named.toLowerCase()] ?? match;
      }
      return match;
    },
  );
}

export function cleanDisplayText(input: string): string {
  return decodeHtmlEntities(input)
    .replace(ZERO_WIDTH_PATTERN, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanExcerpt(
  excerpt: string | undefined,
  maxLength = 110,
): string | undefined {
  if (!excerpt) {
    return undefined;
  }
  const clean = decodeHtmlEntities(excerpt)
    .replace(ZERO_WIDTH_PATTERN, "")
    .replace(LEADING_BULLET_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) {
    return undefined;
  }
  if (clean.length <= maxLength) {
    return clean;
  }
  const cut = clean.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  const clipped = (
    lastSpace > Math.floor(maxLength * 0.64) ? cut.slice(0, lastSpace) : cut
  ).trimEnd();
  return `${clipped}…`;
}

export function hostOf(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

const shortUtcDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function formatShortDateUtc(value: number | undefined): string | null {
  if (value === undefined || !Number.isFinite(value)) {
    return null;
  }
  return shortUtcDate.format(new Date(value));
}

export function formatReadTime(wordCount: number | undefined): string | null {
  if (!wordCount || wordCount <= 0) {
    return null;
  }
  return `${Math.max(1, Math.ceil(wordCount / 220))} min read`;
}

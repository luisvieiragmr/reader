export const MAX_TOPICS = 30;
export const MAX_TOPIC_LENGTH = 48;
export const MAX_SOURCES = 20;

export const KNOWN_AGGREGATOR_HOSTS: ReadonlySet<string> = new Set([
  "news.ycombinator.com",
  "lobste.rs",
  "engineeringblogs.xyz",
  "techmeme.com",
  "reddit.com",
  "old.reddit.com",
  "slashdot.org",
  "devurls.com",
  "hckrnews.com",
  "tldr.tech",
  "daily.dev",
  "echojs.com",
  "brutalist.report",
]);

export function isKnownAggregatorHost(host: string): boolean {
  return KNOWN_AGGREGATOR_HOSTS.has(host.trim().toLowerCase().replace(/^www\./, ""));
}

export type SourceKind = "feed" | "publication" | "aggregator";

export type SourceLink = {
  url: string;
  host: string;
  kind?: SourceKind;
  feedUrl?: string;
  lastFetchedAt?: number;
  lastError?: string;
  itemCount?: number;
  learned?: boolean;
};

export type StoredPreferences = {
  enabled: boolean;
  nextRunAt: number | null;
  topics?: string[];
  sources?: string[];
  briefsEnabled?: boolean;
};

export type NextPreferencesInput = {
  enabled: boolean;
  changed?: boolean;
  topics?: string[];
  sources?: string[];
  urls?: string[];
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Minimum gap between finds collects for active users. */
export const COLLECT_INTERVAL_MS = 4 * HOUR_MS;

/** Reduced gap between finds collects when a user has been inactive. */
export const COLLECT_INACTIVE_INTERVAL_MS = 24 * HOUR_MS;

/** Duration without user activity before finds collection drops to 24h. */
export const COLLECT_INACTIVITY_THRESHOLD_MS = 2 * DAY_MS;

/** Minimum gap between lastActiveAt writes on preferences. */
export const ACTIVITY_TOUCH_INTERVAL_MS = HOUR_MS;

/** Wait before retrying a user whose search failed. */
export const COLLECT_RETRY_MS = HOUR_MS;

export function collectIntervalForActivity(
  lastActiveAt: number | null | undefined,
  now: number,
): number {
  if (
    typeof lastActiveAt === "number" &&
    now - lastActiveAt < COLLECT_INACTIVITY_THRESHOLD_MS
  ) {
    return COLLECT_INTERVAL_MS;
  }
  return COLLECT_INACTIVE_INTERVAL_MS;
}

export function normalizeTopic(input: string): string {
  return input.trim().replace(/\s+/g, " ");
}

export function normalizeTopics(
  inputs: string[],
): { ok: true; topics: string[] } | { ok: false; error: string } {
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const input of inputs) {
    for (const part of input.split(",")) {
      const topic = normalizeTopic(part);
      if (!topic) {
        continue;
      }
      if (topic.length > MAX_TOPIC_LENGTH) {
        return {
          ok: false,
          error: `Topics must be ${MAX_TOPIC_LENGTH} characters or fewer.`,
        };
      }
      const key = topic.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      topics.push(topic);
    }
  }
  if (topics.length > MAX_TOPICS) {
    return { ok: false, error: `Add at most ${MAX_TOPICS} topics.` };
  }
  return { ok: true, topics };
}

export function normalizeSourceUrl(
  input: string,
): { ok: true; source: SourceLink } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a link." };
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: "Enter a valid http(s) link." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Enter a valid http(s) link." };
  }
  if (!parsed.hostname || !parsed.hostname.includes(".")) {
    return { ok: false, error: "Enter a valid http(s) link." };
  }
  parsed.username = "";
  parsed.password = "";
  parsed.hash = "";
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  parsed.hostname = host;
  if (
    (parsed.protocol === "https:" && parsed.port === "443") ||
    (parsed.protocol === "http:" && parsed.port === "80")
  ) {
    parsed.port = "";
  }
  return { ok: true, source: { url: parsed.toString(), host } };
}

export function normalizeSources(
  inputs: string[],
): { ok: true; sources: SourceLink[] } | { ok: false; error: string } {
  const seen = new Set<string>();
  const sources: SourceLink[] = [];
  for (const input of inputs) {
    if (!input.trim()) {
      continue;
    }
    const parsed = normalizeSourceUrl(input);
    if (!parsed.ok) {
      return parsed;
    }
    if (seen.has(parsed.source.url)) {
      continue;
    }
    seen.add(parsed.source.url);
    sources.push(parsed.source);
  }
  if (sources.length > MAX_SOURCES) {
    return { ok: false, error: `Add at most ${MAX_SOURCES} links.` };
  }
  return { ok: true, sources };
}

function sameTopics(left: string[], right: string[]): boolean {
  const toSet = (list: string[]) =>
    Array.from(
      new Set(
        list
          .flatMap((item) => item.split(","))
          .map((item) => normalizeTopic(item).toLowerCase())
          .filter(Boolean),
      ),
    ).sort();
  const a = toSet(left);
  const b = toSet(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function normalizeUrlForCompare(value: string): string {
  const normalized = normalizeSourceUrl(value);
  return normalized.ok ? normalized.source.url : value.trim();
}

function sameSourceUrls(left: string[], right: string[]): boolean {
  const toSet = (list: string[]) =>
    Array.from(new Set(list.map(normalizeUrlForCompare).filter(Boolean))).sort();
  const a = toSet(left);
  const b = toSet(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Keep the existing due time when finds stay on with unchanged topics/sources.
 * Reset to `now` when enabling, when no due time exists, or when topics/sources changed.
 */
export function nextRunAtForSave(
  previous: StoredPreferences | null,
  next: NextPreferencesInput,
  now: number,
): number | null {
  if (!next.enabled) {
    return null;
  }
  if (!previous?.enabled || previous.nextRunAt === null) {
    return now;
  }
  if (next.changed) {
    return now;
  }
  if (
    previous.topics !== undefined &&
    next.topics !== undefined &&
    !sameTopics(previous.topics, next.topics)
  ) {
    return now;
  }
  const nextSources = next.sources ?? next.urls;
  if (
    previous.sources !== undefined &&
    nextSources !== undefined &&
    !sameSourceUrls(previous.sources, nextSources)
  ) {
    return now;
  }
  return previous.nextRunAt;
}

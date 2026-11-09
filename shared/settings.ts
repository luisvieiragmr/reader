export const MAX_TOPICS = 30;
export const MAX_TOPIC_LENGTH = 48;
export const MAX_SOURCES = 20;

export const CADENCES = ["daily", "every_3_days", "weekly"] as const;

export type Cadence = (typeof CADENCES)[number];

export type SourceLink = {
  url: string;
  host: string;
};

export type StoredPreferences = {
  enabled: boolean;
  cadence: Cadence;
  nextRunAt: number | null;
};

const CADENCE_LABELS: Record<Cadence, string> = {
  daily: "Daily",
  every_3_days: "Every 3 days",
  weekly: "Weekly",
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const CADENCE_INTERVALS: Record<Cadence, number> = {
  daily: DAY_MS,
  every_3_days: 3 * DAY_MS,
  weekly: 7 * DAY_MS,
};

/** How many due users one collect run handles before scheduling the rest. */
export const DUE_BATCH = 5;

/** Wait before retrying a user whose search failed. */
export const COLLECT_RETRY_MS = HOUR_MS;

export function cadenceLabel(cadence: Cadence): string {
  return CADENCE_LABELS[cadence];
}

export function cadenceIntervalMs(cadence: Cadence): number {
  return CADENCE_INTERVALS[cadence];
}

export function isCadence(value: string): value is Cadence {
  return (CADENCES as readonly string[]).includes(value);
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

/** Keep the existing due time when the schedule itself did not change. */
export function nextRunAtForSave(
  previous: StoredPreferences | null,
  next: { enabled: boolean; cadence: Cadence },
  now: number,
): number | null {
  if (!next.enabled) {
    return null;
  }
  if (
    previous?.enabled &&
    previous.cadence === next.cadence &&
    previous.nextRunAt !== null
  ) {
    return previous.nextRunAt;
  }
  return now;
}

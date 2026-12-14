export const MIN_SUPPORT = 2;
export const MAX_SIGNALS = 20;

const FINISH_PROGRESS = 80;
const PARTIAL_PROGRESS = 10;
const FINISH_DWELL_MS = 20_000;
const DWELL_CAP_MS = 20 * 60 * 1000;
const SAVE_WEIGHT = 3;
const PARTIAL_WEIGHT = 0.5;
const MAX_DAY_KEYS = 7;
const SPREAD_BONUS_PER_EXTRA_DAY = 0.35;
const MAX_EXTRA_DAYS_BONUS = 3;

export type SignalRow = {
  articleId: string;
  saved: boolean;
  opens: number;
  dwellMs: number;
  maxProgress: number;
  updatedAt: number;
  firstSeenAt?: number;
  dayKeys?: string[];
  consumedAt?: number;
};

export type SignalKind = "save" | "finish" | "partial";

export type RankedSignal = SignalRow & {
  kind: SignalKind;
  weight: number;
  distinctDays: number;
};

export function utcDayKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

export function mergeDayKeys(
  existing: string[] | undefined,
  incoming: string | string[],
): string[] {
  const keys = new Set<string>();
  for (const key of existing ?? []) {
    const trimmed = key.trim();
    if (trimmed) {
      keys.add(trimmed);
    }
  }
  for (const key of Array.isArray(incoming) ? incoming : [incoming]) {
    const trimmed = key.trim();
    if (trimmed) {
      keys.add(trimmed);
    }
  }
  return [...keys].sort().slice(-MAX_DAY_KEYS);
}

/** One entry per unconsumed article across every window read, strongest first. */
export function rankSignals(
  rows: SignalRow[],
  limit = MAX_SIGNALS,
): RankedSignal[] {
  const activeRows = rows.filter((row) => row.consumedAt === undefined);
  const ranked: RankedSignal[] = [];
  for (const row of mergeByArticle(activeRows)) {
    const read = readWeight(row);
    if (!row.saved && read === null) {
      continue;
    }
    const distinctDays = Math.max(1, row.dayKeys?.length ?? 1);
    const spreadMultiplier =
      1 +
      SPREAD_BONUS_PER_EXTRA_DAY *
        Math.min(distinctDays - 1, MAX_EXTRA_DAYS_BONUS);
    const baseWeight = (row.saved ? SAVE_WEIGHT : 0) + (read?.weight ?? 0);
    ranked.push({
      ...row,
      kind: row.saved ? "save" : read && read.finished ? "finish" : "partial",
      weight: Number((baseWeight * spreadMultiplier).toFixed(4)),
      distinctDays,
    });
  }
  ranked.sort((a, b) => b.weight - a.weight || b.updatedAt - a.updatedAt);
  return ranked.slice(0, limit);
}

function mergeByArticle(rows: SignalRow[]): SignalRow[] {
  const merged = new Map<string, SignalRow>();
  for (const row of rows) {
    const rowDays =
      row.dayKeys && row.dayKeys.length > 0
        ? row.dayKeys
        : row.updatedAt > 1_000_000_000_000
          ? [utcDayKey(row.updatedAt)]
          : [];
    const current = merged.get(row.articleId);
    if (!current) {
      merged.set(row.articleId, {
        ...row,
        firstSeenAt: row.firstSeenAt ?? row.updatedAt,
        ...(rowDays.length > 0 ? { dayKeys: mergeDayKeys(undefined, rowDays) } : {}),
      });
      continue;
    }
    current.saved = current.saved || row.saved;
    current.opens += row.opens;
    current.dwellMs += row.dwellMs;
    current.maxProgress = Math.max(current.maxProgress, row.maxProgress);
    current.updatedAt = Math.max(current.updatedAt, row.updatedAt);
    current.firstSeenAt = Math.min(
      current.firstSeenAt ?? current.updatedAt,
      row.firstSeenAt ?? row.updatedAt,
    );
    if (rowDays.length > 0 || current.dayKeys) {
      current.dayKeys = mergeDayKeys(current.dayKeys, rowDays);
    }
  }
  return [...merged.values()];
}

function readWeight(
  row: SignalRow,
): { weight: number; finished: boolean } | null {
  if (row.maxProgress < PARTIAL_PROGRESS) {
    return null;
  }
  if (row.maxProgress < FINISH_PROGRESS || row.dwellMs < FINISH_DWELL_MS) {
    return { weight: PARTIAL_WEIGHT, finished: false };
  }
  const dwell = Math.min(row.dwellMs, DWELL_CAP_MS) / DWELL_CAP_MS;
  const reopens = Math.min(Math.max(row.opens - 1, 0), 4) * 0.25;
  return { weight: 1 + dwell + reopens, finished: true };
}

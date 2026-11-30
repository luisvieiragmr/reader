export const MIN_SUPPORT = 2;
export const MAX_SIGNALS = 12;

const FINISH_PROGRESS = 80;
const PARTIAL_PROGRESS = 10;
const FINISH_DWELL_MS = 20_000;
const DWELL_CAP_MS = 20 * 60 * 1000;
const SAVE_WEIGHT = 3;
const PARTIAL_WEIGHT = 0.5;

export type SignalRow = {
  articleId: string;
  saved: boolean;
  opens: number;
  dwellMs: number;
  maxProgress: number;
  updatedAt: number;
};

export type SignalKind = "save" | "finish" | "partial";

export type RankedSignal = SignalRow & {
  kind: SignalKind;
  weight: number;
};

/** One entry per article across every window read, strongest first. */
export function rankSignals(
  rows: SignalRow[],
  limit = MAX_SIGNALS,
): RankedSignal[] {
  const ranked: RankedSignal[] = [];
  for (const row of mergeByArticle(rows)) {
    const read = readWeight(row);
    if (!row.saved && read === null) {
      continue;
    }
    ranked.push({
      ...row,
      kind: row.saved ? "save" : read && read.finished ? "finish" : "partial",
      weight: (row.saved ? SAVE_WEIGHT : 0) + (read?.weight ?? 0),
    });
  }
  ranked.sort((a, b) => b.weight - a.weight || b.updatedAt - a.updatedAt);
  return ranked.slice(0, limit);
}

function mergeByArticle(rows: SignalRow[]): SignalRow[] {
  const merged = new Map<string, SignalRow>();
  for (const row of rows) {
    const current = merged.get(row.articleId);
    if (!current) {
      merged.set(row.articleId, { ...row });
      continue;
    }
    current.saved = current.saved || row.saved;
    current.opens += row.opens;
    current.dwellMs += row.dwellMs;
    current.maxProgress = Math.max(current.maxProgress, row.maxProgress);
    current.updatedAt = Math.max(current.updatedAt, row.updatedAt);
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

import type {
  SearchSource,
  SearchableItem,
} from "@astryxdesign/core/Typeahead/utils";
import type {
  LibrarySearchHit,
  LibrarySearchResponse,
  SearchCollection,
} from "@/lib/reader-api";
import type { QueueThemeMode } from "@/lib/appearance";
import { cleanDisplayText } from "../../shared/text-clean";

export type PaletteAction =
  | { kind: "navigate"; href: string }
  | { kind: "external"; href: string }
  | { kind: "save-url" }
  | { kind: "theme"; theme: QueueThemeMode };

export type PaletteItemData = {
  group: string;
  subtitle?: string;
  snippet?: string;
  icon:
    | "home"
    | "saved"
    | "highlights"
    | "brief"
    | "settings"
    | "chat"
    | "plus"
    | "theme"
    | "article";
  keywords?: string;
  articleId?: string;
  action: PaletteAction;
};

export type PaletteItem = SearchableItem<PaletteItemData>;

const DEFAULT_DEBOUNCE_MS = 160;
const DEFAULT_CACHE_LIMIT = 24;

function iconForCollection(
  collection: SearchCollection,
): PaletteItemData["icon"] {
  switch (collection) {
    case "highlight":
      return "highlights";
    case "brief":
    case "magazine":
      return "brief";
    case "bookmark":
      return "saved";
    default:
      return "article";
  }
}

function groupForCollection(collection: SearchCollection): string {
  switch (collection) {
    case "highlight":
      return "Highlights";
    case "brief":
      return "Research briefs";
    case "magazine":
      return "Magazine";
    case "bookmark":
      return "Bookmarks";
    default:
      return "Library matches";
  }
}

export function hitToPaletteItem(hit: LibrarySearchHit): PaletteItem {
  const title = cleanDisplayText(hit.title);
  return {
    id: `lib:${hit.chunkId}`,
    label: title,
    auxiliaryData: {
      group: groupForCollection(hit.collection),
      subtitle: hit.context,
      snippet: hit.snippet,
      icon: iconForCollection(hit.collection),
      ...(hit.articleId ? { articleId: hit.articleId } : {}),
      action: { kind: "navigate", href: hit.href },
    },
  };
}

export type HybridPaletteRefs = {
  dynamicActions: Map<string, PaletteAction>;
  remoteCache: Map<string, PaletteItem[]>;
  abortController: AbortController | null;
  timer: ReturnType<typeof setTimeout> | null;
  settlePending: (() => void) | null;
};

export function createHybridPaletteRefs(): HybridPaletteRefs {
  return {
    dynamicActions: new Map(),
    remoteCache: new Map(),
    abortController: null,
    timer: null,
    settlePending: null,
  };
}

/**
 * Cancels any pending debounce timer or in-flight fetch AND immediately settles
 * its Promise so React 19 `startTransition(async () => ...)` never deadlocks.
 */
export function cancelHybridPaletteSearch(refs: HybridPaletteRefs): void {
  refs.abortController?.abort();
  refs.abortController = null;
  if (refs.timer) {
    clearTimeout(refs.timer);
    refs.timer = null;
  }
  const settle = refs.settlePending;
  refs.settlePending = null;
  settle?.();
}

export function createHybridPaletteSearchSource(args: {
  items: readonly PaletteItem[];
  refs: HybridPaletteRefs;
  fetchRemote: (
    query: string,
    signal: AbortSignal,
  ) => Promise<LibrarySearchResponse>;
  debounceMs?: number;
  cacheLimit?: number;
}): SearchSource<PaletteItem> {
  const { items, refs, fetchRemote } = args;
  const debounceMs = args.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const cacheLimit = args.cacheLimit ?? DEFAULT_CACHE_LIMIT;

  const filterLocal = (trimmed: string): PaletteItem[] => {
    const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) {
      return items.slice(0, 12);
    }
    return items.filter((item) => {
      const haystack =
        `${item.label} ${item.auxiliaryData?.subtitle ?? ""} ${item.auxiliaryData?.keywords ?? ""}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  };

  const mergeResults = (
    local: PaletteItem[],
    remote: PaletteItem[],
  ): PaletteItem[] => {
    if (remote.length === 0) {
      return local;
    }
    const remoteArticleIds = new Set<string>();
    for (const item of remote) {
      if (item.auxiliaryData?.articleId) {
        remoteArticleIds.add(item.auxiliaryData.articleId);
      }
      if (item.auxiliaryData?.action) {
        refs.dynamicActions.set(item.id, item.auxiliaryData.action);
      }
    }

    const localCommands = local.filter(
      (item) =>
        item.id.startsWith("action:") ||
        item.id.startsWith("nav:") ||
        item.id.startsWith("theme:"),
    );
    const localUnmatchedDocs = local.filter(
      (item) =>
        !item.id.startsWith("action:") &&
        !item.id.startsWith("nav:") &&
        !item.id.startsWith("theme:") &&
        !(
          item.auxiliaryData?.articleId &&
          remoteArticleIds.has(item.auxiliaryData.articleId)
        ),
    );

    return [...localCommands, ...remote, ...localUnmatchedDocs];
  };

  return {
    bootstrap: () => items.slice(0, 12),
    cancel: () => cancelHybridPaletteSearch(refs),
    search: (rawQuery: string) => {
      cancelHybridPaletteSearch(refs);
      const trimmed = rawQuery.trim();
      const local = filterLocal(trimmed);
      if (trimmed.length < 2) {
        return local;
      }

      const cacheKey = trimmed.toLowerCase();
      const cached = refs.remoteCache.get(cacheKey);
      if (cached) {
        return mergeResults(local, cached);
      }

      const controller = new AbortController();
      refs.abortController = controller;

      return new Promise<PaletteItem[]>((resolve) => {
        let settled = false;
        const finish = (result: PaletteItem[]) => {
          if (settled) {
            return;
          }
          settled = true;
          if (refs.settlePending === cancelCurrent) {
            refs.settlePending = null;
          }
          resolve(result);
        };
        const cancelCurrent = () => finish(local);
        refs.settlePending = cancelCurrent;

        refs.timer = setTimeout(async () => {
          refs.timer = null;
          if (controller.signal.aborted) {
            finish(local);
            return;
          }
          try {
            const data = await fetchRemote(trimmed, controller.signal);
            if (controller.signal.aborted) {
              finish(local);
              return;
            }
            const remoteItems = data.results.map(hitToPaletteItem);
            for (const item of remoteItems) {
              if (item.auxiliaryData?.action) {
                refs.dynamicActions.set(item.id, item.auxiliaryData.action);
              }
            }
            if (refs.remoteCache.size >= cacheLimit) {
              const oldestKey = refs.remoteCache.keys().next().value;
              if (oldestKey) {
                refs.remoteCache.delete(oldestKey);
              }
            }
            refs.remoteCache.set(cacheKey, remoteItems);
            finish(mergeResults(local, remoteItems));
          } catch {
            finish(local);
          }
        }, debounceMs);
      });
    },
  };
}

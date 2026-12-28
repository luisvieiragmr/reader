import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  cancelHybridPaletteSearch,
  createHybridPaletteRefs,
  createHybridPaletteSearchSource,
  type PaletteItem,
} from "./palette-search-source";

const LOCAL_ITEMS: PaletteItem[] = [
  {
    id: "action:chat",
    label: "Ask Queue",
    auxiliaryData: {
      group: "Quick actions",
      icon: "chat",
      action: { kind: "navigate", href: "/chat" },
    },
  },
  {
    id: "article:a1",
    label: "SQLite WAL",
    auxiliaryData: {
      group: "Saved articles",
      icon: "article",
      articleId: "a1",
      action: { kind: "navigate", href: "/read/a1" },
    },
  },
];

describe("createHybridPaletteSearchSource", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("rapid keystrokes settle EVERY superseded promise so React 19 transitions never deadlock", async () => {
    const refs = createHybridPaletteRefs();
    const fetchRemote = vi.fn(async (query: string) => ({
      results: [
        {
          chunkId: "chunk_42",
          sourceKey: "article:a2",
          collection: "bookmark" as const,
          articleId: "a2",
          title: `Result for ${query}`,
          href: "/read/a2",
          snippet: "Matched passage snippet.",
          anchorText: "Matched passage snippet.",
          context: "X bookmark · @author",
          score: 0.91,
          matchedChunkCount: 1,
        },
      ],
      usedVector: true,
      fallbackUsed: false,
    }));

    const source = createHybridPaletteSearchSource({
      items: LOCAL_ITEMS,
      refs,
      fetchRemote,
      debounceMs: 150,
    });

    const p1 = Promise.resolve(source.search("co"));
    vi.advanceTimersByTime(40);
    const p2 = Promise.resolve(source.search("con"));
    vi.advanceTimersByTime(40);
    const p3 = Promise.resolve(source.search("cont"));
    vi.advanceTimersByTime(40);
    const p4 = Promise.resolve(source.search("context"));

    // Superseded promises MUST settle immediately instead of hanging forever.
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(Array.isArray(r1)).toBe(true);
    expect(Array.isArray(r2)).toBe(true);
    expect(Array.isArray(r3)).toBe(true);

    // Only the final debounced query should hit the backend.
    await vi.advanceTimersByTimeAsync(160);
    const r4 = await p4;
    expect(fetchRemote).toHaveBeenCalledTimes(1);
    expect(fetchRemote).toHaveBeenCalledWith("context", expect.any(AbortSignal));

    // Returned remote hit registers its navigate action in dynamicActions for click handling.
    expect(r4.some((item) => item.id === "lib:chunk_42")).toBe(true);
    expect(refs.dynamicActions.get("lib:chunk_42")).toEqual({
      kind: "navigate",
      href: "/read/a2",
    });
  });

  test("cancel() aborts an in-flight fetch and immediately settles the pending promise", async () => {
    const refs = createHybridPaletteRefs();
    let capturedSignal: AbortSignal | undefined;
    const fetchRemote = vi.fn(
      (_query: string, signal: AbortSignal) =>
        new Promise<never>((_resolve, reject) => {
          capturedSignal = signal;
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    const source = createHybridPaletteSearchSource({
      items: LOCAL_ITEMS,
      refs,
      fetchRemote,
      debounceMs: 100,
    });

    const pending = Promise.resolve(source.search("context"));
    await vi.advanceTimersByTimeAsync(110);
    expect(fetchRemote).toHaveBeenCalledTimes(1);

    cancelHybridPaletteSearch(refs);
    expect(capturedSignal?.aborted).toBe(true);

    const resolved = await pending;
    expect(Array.isArray(resolved)).toBe(true);
  });
});

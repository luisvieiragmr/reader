import { beforeEach, describe, expect, test, vi } from "vitest";

const searchLibraryMock = vi.fn();
const convexForRequestMock = vi.fn();

vi.mock("@/lib/reader-server", () => ({
  searchLibrary: (...args: unknown[]) => searchLibraryMock(...args),
}));

vi.mock("@/lib/convex-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/convex-request")>();
  return {
    ...actual,
    convexForRequest: (...args: unknown[]) => convexForRequestMock(...args),
  };
});

import { GET, POST } from "./route";

describe("/api/library/search", () => {
  beforeEach(() => {
    searchLibraryMock.mockReset();
    convexForRequestMock.mockReset();
    convexForRequestMock.mockResolvedValue({ fakeConvex: true });
    searchLibraryMock.mockResolvedValue({
      results: [
        {
          chunkId: "chunk_1",
          sourceKey: "article:a1",
          collection: "saved",
          articleId: "a1",
          title: "SQLite WAL",
          href: "/read/a1",
          snippet: "Frames stream to object storage.",
          anchorText: "Frames stream to object storage.",
          context: "Saved article · sqlite.org",
          score: 0.91,
          matchedChunkCount: 1,
        },
      ],
      usedVector: true,
      fallbackUsed: false,
    });
  });

  test("GET returns empty response when q is blank and delegates fast search otherwise", async () => {
    const emptyRes = await GET(new Request("https://reader.example.com/api/library/search?q=%20%20"));
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({
      results: [],
      usedVector: false,
      fallbackUsed: false,
    });
    expect(searchLibraryMock).not.toHaveBeenCalled();

    const res = await GET(
      new Request(
        "https://reader.example.com/api/library/search?q=sqlite&mode=fast&limit=6&collection=saved&collection=highlight",
      ),
    );
    expect(res.status).toBe(200);
    expect(searchLibraryMock).toHaveBeenCalledWith(
      { fakeConvex: true },
      {
        query: "sqlite",
        mode: "fast",
        limit: 6,
        collections: ["saved", "highlight"],
      },
    );
  });

  test("POST validates typed searches and collections and rejects malformed payloads", async () => {
    const bad = await POST(
      new Request("https://reader.example.com/api/library/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "sqlite", collections: ["unknown"] }),
      }),
    );
    expect(bad.status).toBe(400);

    const ok = await POST(
      new Request("https://reader.example.com/api/library/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: "sqlite wal",
          searches: [
            { type: "lex", query: "Litestream" },
            { type: "hyde", query: "continuous replication of sqlite frames" },
          ],
          collections: ["saved", "brief"],
          limit: 5,
          minScore: 0.25,
          explain: true,
        }),
      }),
    );
    expect(ok.status).toBe(200);
    expect(searchLibraryMock).toHaveBeenCalledWith(
      { fakeConvex: true },
      {
        query: "sqlite wal",
        searches: [
          { type: "lex", query: "Litestream" },
          { type: "hyde", query: "continuous replication of sqlite frames" },
        ],
        collections: ["saved", "brief"],
        mode: "hybrid",
        limit: 5,
        minScore: 0.25,
        explain: true,
      },
    );
  });
});

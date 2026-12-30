import { beforeEach, describe, expect, test, vi } from "vitest";

const convexForRequestMock = vi.fn();
const readArticlesMock = vi.fn();
const readHighlightsMock = vi.fn();
const readBriefsMock = vi.fn();
const readBookmarksMock = vi.fn();
const readXConnectionStatusMock = vi.fn();

vi.mock("@/lib/convex-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/convex-request")>();
  return {
    ...actual,
    convexForRequest: (...args: unknown[]) => convexForRequestMock(...args),
  };
});

vi.mock("@/lib/reader-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reader-server")>();
  return {
    ...actual,
    readArticles: (...args: unknown[]) => readArticlesMock(...args),
    readHighlights: (...args: unknown[]) => readHighlightsMock(...args),
    readBriefs: (...args: unknown[]) => readBriefsMock(...args),
    readBookmarks: (...args: unknown[]) => readBookmarksMock(...args),
    readXConnectionStatus: (...args: unknown[]) =>
      readXConnectionStatusMock(...args),
  };
});

import { GET } from "./route";

describe("/api/saved", () => {
  beforeEach(() => {
    convexForRequestMock.mockReset();
    readArticlesMock.mockReset();
    readHighlightsMock.mockReset();
    readBriefsMock.mockReset();
    readBookmarksMock.mockReset();
    readXConnectionStatusMock.mockReset();
    convexForRequestMock.mockResolvedValue({ fakeConvex: true });
  });

  test("fetches only the requested tab", async () => {
    readArticlesMock.mockResolvedValue([{ _id: "a1", title: "Saved" }]);
    readHighlightsMock.mockResolvedValue([{ _id: "h1", quote: "Quoted" }]);
    readBriefsMock.mockResolvedValue([{ _id: "b1", title: "Brief" }]);
    readBookmarksMock.mockResolvedValue([{ _id: "bm1", title: "Bookmark" }]);
    readXConnectionStatusMock.mockResolvedValue({
      connected: true,
      xUserId: "1",
      xUsername: "reader",
      syncEnabled: true,
    });

    const savedRes = await GET(
      new Request("https://reader.example.com/api/saved"),
    );
    expect(savedRes.status).toBe(200);
    expect(await savedRes.json()).toEqual({
      tab: "saved",
      articles: [{ _id: "a1", title: "Saved" }],
    });
    expect(readArticlesMock).toHaveBeenCalledTimes(1);
    expect(readHighlightsMock).not.toHaveBeenCalled();
    expect(readBriefsMock).not.toHaveBeenCalled();
    expect(readBookmarksMock).not.toHaveBeenCalled();

    const hlRes = await GET(
      new Request("https://reader.example.com/api/saved?tab=highlights"),
    );
    expect(hlRes.status).toBe(200);
    expect(await hlRes.json()).toEqual({
      tab: "highlights",
      highlights: [{ _id: "h1", quote: "Quoted" }],
    });
    expect(readHighlightsMock).toHaveBeenCalledTimes(1);

    const briefsRes = await GET(
      new Request("https://reader.example.com/api/saved?tab=briefs"),
    );
    expect(briefsRes.status).toBe(200);
    expect(await briefsRes.json()).toEqual({
      tab: "briefs",
      briefs: [{ _id: "b1", title: "Brief" }],
    });
    expect(readBriefsMock).toHaveBeenCalledTimes(1);

    const bmRes = await GET(
      new Request("https://reader.example.com/api/saved?tab=bookmarks"),
    );
    expect(bmRes.status).toBe(200);
    expect(await bmRes.json()).toEqual({
      tab: "bookmarks",
      bookmarks: [{ _id: "bm1", title: "Bookmark" }],
      xConnected: true,
    });
    expect(readBookmarksMock).toHaveBeenCalledTimes(1);
    expect(readXConnectionStatusMock).toHaveBeenCalledTimes(1);
  });

  test("rejects unknown tabs with 400", async () => {
    const res = await GET(
      new Request("https://reader.example.com/api/saved?tab=bogus"),
    );
    expect(res.status).toBe(400);
    expect(convexForRequestMock).not.toHaveBeenCalled();
  });
});

import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, test, vi } from "vitest";

const convexForRequestMock = vi.fn();
const dismissFindMock = vi.fn();
const saveFindMock = vi.fn();

vi.mock("@/lib/convex-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/convex-request")>();
  return {
    ...actual,
    convexForRequest: (...args: unknown[]) => convexForRequestMock(...args),
  };
});

vi.mock("@/lib/reader-server", () => ({
  dismissFind: (...args: unknown[]) => dismissFindMock(...args),
  saveFind: (...args: unknown[]) => saveFindMock(...args),
}));

import { DELETE, POST } from "./route";

describe("/api/finds/[id]", () => {
  const fakeConvex = { mock: true };

  beforeEach(() => {
    convexForRequestMock.mockReset().mockResolvedValue(fakeConvex);
    dismissFindMock.mockReset();
    saveFindMock.mockReset();
  });

  test("DELETE dismisses the find and returns ok", async () => {
    dismissFindMock.mockResolvedValue(undefined);
    const response = await DELETE(
      new Request("https://example.test/api/finds/find_1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "find_1" }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(dismissFindMock).toHaveBeenCalledWith(fakeConvex, "find_1");
  });

  test("DELETE maps missing find to 404", async () => {
    dismissFindMock.mockRejectedValue(new ConvexError("Find not found."));
    const response = await DELETE(
      new Request("https://example.test/api/finds/missing", { method: "DELETE" }),
      { params: Promise.resolve({ id: "missing" }) },
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Find not found." });
  });

  test("POST saves the find with optional fallback url", async () => {
    saveFindMock.mockResolvedValue({ id: "article_42" });
    const response = await POST(
      new Request("https://example.test/api/finds/find_2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/post" }),
      }),
      { params: Promise.resolve({ id: "find_2" }) },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "article_42" });
    expect(saveFindMock).toHaveBeenCalledWith(
      fakeConvex,
      "find_2",
      "https://example.com/post",
    );
  });

  test("POST rejects non-string url with 400", async () => {
    const response = await POST(
      new Request("https://example.test/api/finds/find_2", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: 123 }),
      }),
      { params: Promise.resolve({ id: "find_2" }) },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid URL." });
    expect(saveFindMock).not.toHaveBeenCalled();
  });
});

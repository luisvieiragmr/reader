import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiError, readerApiWithAuthRetry } from "./reader-api";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("readerApiWithAuthRetry", () => {
  test("calls endpoint once when session token is ready and request succeeds", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ added: 0, scheduled: false, async: true }));
    globalThis.fetch = fetchMock;
    const getToken = vi.fn().mockResolvedValue("token-1");

    const result = await readerApiWithAuthRetry<{ added: number }>(
      "/api/search",
      { method: "POST", body: "{}" },
      getToken,
    );

    expect(result).toEqual({ added: 0, scheduled: false, async: true });
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("refreshes Clerk session token with skipCache and retries once after a transient 401", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Not authenticated" }, 401))
      .mockResolvedValueOnce(jsonResponse({ added: 1, scheduled: true, async: true }));
    globalThis.fetch = fetchMock;
    const getToken = vi
      .fn()
      .mockResolvedValueOnce("stale-token")
      .mockResolvedValueOnce("fresh-token");

    const result = await readerApiWithAuthRetry<{ added: number }>(
      "/api/search",
      { method: "POST", body: "{}" },
      getToken,
    );

    expect(result).toEqual({ added: 1, scheduled: true, async: true });
    expect(getToken).toHaveBeenNthCalledWith(1);
    expect(getToken).toHaveBeenNthCalledWith(2, { skipCache: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("does not call the API when no session token is available", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    globalThis.fetch = fetchMock;
    const getToken = vi.fn().mockResolvedValue(null);

    await expect(
      readerApiWithAuthRetry("/api/search", { method: "POST", body: "{}" }, getToken),
    ).rejects.toMatchObject({
      message: "Not authenticated",
      status: 401,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("does not retry non-401 errors", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Server exploded" }, 500));
    globalThis.fetch = fetchMock;
    const getToken = vi.fn().mockResolvedValue("token-1");

    const caught = await readerApiWithAuthRetry(
      "/api/search",
      { method: "POST", body: "{}" },
      getToken,
    ).catch((err: unknown) => err);

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(500);
    expect((caught as ApiError).message).toBe("Server exploded");
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("rethrows 401 when refresh returns null", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "Not authenticated" }, 401));
    globalThis.fetch = fetchMock;
    const getToken = vi
      .fn()
      .mockResolvedValueOnce("stale-token")
      .mockResolvedValueOnce(null);

    await expect(
      readerApiWithAuthRetry("/api/search", { method: "POST", body: "{}" }, getToken),
    ).rejects.toMatchObject({
      message: "Not authenticated",
      status: 401,
    });
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

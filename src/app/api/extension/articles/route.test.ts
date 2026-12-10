// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { mutation, extract } = vi.hoisted(() => ({ mutation: vi.fn(), extract: vi.fn() }));
vi.mock("convex/browser", () => ({ ConvexHttpClient: class { mutation = mutation; } }));
vi.mock("@/lib/extract-article", () => ({ extractArticle: extract }));

import { POST } from "./route";
import { api } from "../../../../../convex/_generated/api";
import { getFunctionName } from "convex/server";

const url = "https://x.com/lgrammel/status/2130963806859796921";
const capture = {
  kind: "x-article", url, title: "A complete article",
  html: "<p>This is the full article body captured from the page. Saving it should not make a second request to X, and the saved record should retain all the meaningful content of this paragraph.</p>",
};

function request(body: unknown, authenticated = true) {
  return new Request("https://reader.example/api/extension/articles", {
    method: "POST",
    headers: authenticated ? { authorization: `Bearer ${"a".repeat(64)}` } : {},
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SAFARI_EXTENSION_SECRET", "test-secret".repeat(4));
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
  mutation.mockResolvedValueOnce("authorized").mockResolvedValue("article-id");
});
afterEach(() => vi.unstubAllEnvs());

test("saves captured content through the existing credential and upsert flow", async () => {
  const response = await POST(request({ url, capture }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ id: "article-id" });
  expect(extract).not.toHaveBeenCalled();
  expect(mutation.mock.calls.map(([fn]) => getFunctionName(fn))).toEqual(["safari:beginSave", "safari:finishSave"]);
  expect(mutation).toHaveBeenNthCalledWith(2, api.safari.finishSave, expect.objectContaining({
    article: expect.objectContaining({ url, title: capture.title, bodyHtml: expect.stringContaining("full article body") }),
  }));
});

test("focus mode saves to the same URL as the post", async () => {
  const focus = url.replace("/status/", "/article/");
  const response = await POST(request({ url: `${focus}?s=20`, capture: { ...capture, url: focus } }));
  expect(response.status).toBe(201);
  expect(mutation.mock.calls[1][1].article.url).toBe(url);
});

test("keeps URL extraction for other public websites", async () => {
  const article = { url: "https://example.com/article", title: "Other site", bodyHtml: "Article text", wordCount: 2 };
  extract.mockResolvedValueOnce(article);
  expect((await POST(request({ url: article.url }))).status).toBe(201);
  expect(extract).toHaveBeenCalledWith(article.url, expect.any(Function));
  expect(mutation.mock.calls[1][1].article).toEqual(article);
});

test.each([
  [{ url }, 422],
  [{ url, capture: { ...capture, html: "<p>Loading</p>" } }, 422],
  [{ url, capture: { ...capture, url: "https://x.com/someone/status/123" } }, 400],
  [{ url: "https://example.com/article", capture }, 400],
  [{ url: "https://127.0.0.1/article", capture }, 400],
])("does not write or fetch on an invalid capture", async (body, status) => {
  expect((await POST(request(body))).status).toBe(status);
  expect(mutation.mock.calls.some(([fn]) => getFunctionName(fn) === "safari:finishSave")).toBe(false);
  expect(extract).not.toHaveBeenCalled();
});

test("requires a Safari credential before processing capture", async () => {
  expect((await POST(request({ url, capture }, false))).status).toBe(401);
  expect(mutation).not.toHaveBeenCalled();
});

test.each([["unauthorized", 401], ["limited", 429]])("honors connection status %s", async (status, code) => {
  mutation.mockReset().mockResolvedValue(status);
  expect((await POST(request({ url, capture }))).status).toBe(code);
  expect(mutation).toHaveBeenCalledTimes(1);
});

test("does not report success if the connection is revoked during saving", async () => {
  mutation.mockReset().mockResolvedValueOnce("authorized").mockResolvedValueOnce(null);
  expect((await POST(request({ url, capture }))).status).toBe(401);
});

// @vitest-environment node
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { expect, test, vi } from "vitest";

const script = readFileSync(new URL("./background.js", import.meta.url), "utf8");
const captureScript = readFileSync(new URL("./capture-x-article.js", import.meta.url), "utf8");
const url = "https://x.com/lgrammel/status/2130963806859796921";
const capture = { kind: "x-article", url, title: "Captured", html: "<p>Article body</p>" };

function extension() {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ id: "article-id" }), { status: 201 }));
  const executeScript = vi.fn().mockResolvedValue([{ result: capture }]);
  const setTitle = vi.fn();
  const setIcon = vi.fn();
  const addListener = vi.fn();
  const context = createContext({
    READER_ORIGIN: "https://reader.example", URL, AbortSignal, TextEncoder,
    fetch,
    browser: {
      scripting: { executeScript },
      storage: { local: { get: vi.fn(async () => ({ token: "a".repeat(64) })) } },
      action: { onClicked: { addListener }, setTitle, setIcon, setBadgeText: vi.fn() },
    },
  });
  runInContext(captureScript, context);
  runInContext(script, context);
  const click = addListener.mock.calls[0][0] as (tab: { id: number; url: string }) => Promise<void>;
  return { fetch, executeScript, setTitle, setIcon, click };
}

test("injects into only the clicked X tab and sends capture with the existing credential", async () => {
  const ext = extension();
  await ext.click({ id: 7, url });
  expect(ext.executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, func: expect.any(Function), args: [url] });
  const [target, init] = ext.fetch.mock.calls[0] as unknown as [URL, RequestInit];
  expect(target.href).toBe("https://reader.example/api/extension/articles");
  expect(JSON.parse(init.body as string)).toEqual({ url, capture });
  expect(init.headers).toMatchObject({ Authorization: `Bearer ${"a".repeat(64)}` });
  expect(ext.setTitle).toHaveBeenLastCalledWith({ tabId: 7, title: "Saved to Reader" });
});

test("other sites still save only their URL", async () => {
  const ext = extension();
  await ext.click({ id: 7, url: "https://example.com/article" });
  expect(ext.executeScript).not.toHaveBeenCalled();
  const [, init] = ext.fetch.mock.calls[0] as unknown as [URL, RequestInit];
  expect(JSON.parse(init.body as string)).toEqual({ url: "https://example.com/article" });
});

test("never posts or reports success when capture is incomplete", async () => {
  const ext = extension();
  ext.executeScript.mockResolvedValue([{ result: { error: "Open the full X article, wait for it to load, then save again." } }]);
  await ext.click({ id: 7, url });
  expect(ext.fetch).not.toHaveBeenCalled();
  expect(ext.setTitle).toHaveBeenLastCalledWith({ tabId: 7, title: expect.stringContaining("Open the full X article") });
  expect(ext.setIcon.mock.calls.every(([arg]) => !arg.path[16].includes("saved-"))).toBe(true);
});

test("reports a Safari access error when script injection is denied", async () => {
  const ext = extension();
  ext.executeScript.mockRejectedValue(new Error("Missing host permission"));
  await ext.click({ id: 7, url });
  expect(ext.fetch).not.toHaveBeenCalled();
  expect(ext.setTitle).toHaveBeenLastCalledWith({ tabId: 7, title: expect.stringContaining("Allow Save to Reader access") });
});

test("reports server validation failures without a saved checkmark", async () => {
  const ext = extension();
  ext.fetch.mockResolvedValue(new Response(JSON.stringify({ error: "Incomplete article" }), { status: 422 }));
  await ext.click({ id: 7, url });
  expect(ext.setTitle).toHaveBeenLastCalledWith({ tabId: 7, title: expect.stringContaining("Incomplete article") });
  expect(ext.setIcon.mock.calls.every(([arg]) => !arg.path[16].includes("saved-"))).toBe(true);
});

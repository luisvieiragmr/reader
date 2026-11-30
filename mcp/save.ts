import { createHash } from "node:crypto";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

function apiUrl(path: string): string {
  return new URL(path, new URL(requireEnv("MCP_RESOURCE_URL")).origin).href;
}

async function readerFetch<T>(
  path: string,
  token: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : "Request failed.";
    throw new Error(message);
  }
  return data as T;
}

export async function saveArticleForMcp(rawUrl: string, token: string): Promise<{
  id: string;
  url: string;
  title: string;
}> {
  return await readerFetch("/api/articles", token, {
    method: "POST",
    body: JSON.stringify({ url: rawUrl }),
  });
}

function readerUrl(id: string) {
  return new URL(`/read/${id}`, requireEnv("MCP_RESOURCE_URL")).href;
}

export async function saveTextArticleForMcp(
  { title, content, source = "ChatGPT" }: { title: string; content: string; source?: string },
  token: string,
) {
  const text = content.replace(/\r\n?/g, "\n");
  // The per-user URL index also makes retrying the same text save idempotent.
  const key = createHash("sha256").update(JSON.stringify([title, text, source])).digest("hex");
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const bodyHtml = escaped.split(/\n[ \t]*\n+/).map((paragraph) => `<p>${paragraph.replaceAll("\n", "<br>")}</p>`).join("");
  const saved = await readerFetch<{ id: string }>("/api/articles", token, {
    method: "POST",
    body: JSON.stringify({
      url: `urn:reader:text:${key}`,
      title,
      source,
      bodyHtml,
      excerpt: text.slice(0, 240),
      wordCount: text.split(/\s+/).length,
    }),
  });
  return { id: saved.id, url: readerUrl(saved.id) };
}

export async function listArticlesForMcp(token: string): Promise<
  Array<{
    id: string;
    url: string;
    title: string;
    source?: string;
    wordCount: number;
  }>
> {
  const rows = await readerFetch<
    Array<{
      _id: string;
      url: string;
      title: string;
      source?: string;
      wordCount: number;
    }>
  >("/api/articles", token);
  return rows.map((row) => ({
    id: row._id,
    url: row.url.startsWith("urn:reader:") ? readerUrl(row._id) : row.url,
    title: row.title,
    source: row.source,
    wordCount: row.wordCount,
  }));
}

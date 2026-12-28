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

export type McpSearchInput = {
  query?: string;
  searches?: Array<{ type: "lex" | "vec" | "hyde"; query: string }>;
  collections?: Array<"saved" | "bookmark" | "brief" | "magazine" | "highlight">;
  limit?: number;
  minScore?: number;
  collapseBySource?: boolean;
};

export type McpSearchResult = {
  results: Array<{
    chunkId: string;
    collection: string;
    articleId?: string;
    magazinePieceId?: string;
    highlightId?: string;
    title: string;
    heading?: string;
    author?: string;
    sourceLabel?: string;
    url?: string;
    readerUrl: string;
    snippet: string;
    context: string;
    score: number;
    matchedChunkCount: number;
  }>;
  usedVector: boolean;
  fallbackUsed: boolean;
};

export async function searchLibraryForMcp(
  input: McpSearchInput,
  token: string,
): Promise<McpSearchResult> {
  const raw = await readerFetch<{
    results: Array<{
      chunkId: string;
      collection: string;
      articleId?: string;
      magazinePieceId?: string;
      highlightId?: string;
      title: string;
      heading?: string;
      author?: string;
      sourceLabel?: string;
      url?: string;
      href: string;
      snippet: string;
      context: string;
      score: number;
      matchedChunkCount: number;
    }>;
    usedVector: boolean;
    fallbackUsed: boolean;
  }>("/api/library/search", token, {
    method: "POST",
    body: JSON.stringify({ ...input, mode: "hybrid" }),
  });

  const origin = new URL(requireEnv("MCP_RESOURCE_URL")).origin;
  return {
    usedVector: raw.usedVector,
    fallbackUsed: raw.fallbackUsed,
    results: raw.results.map((item) => ({
      chunkId: item.chunkId,
      collection: item.collection,
      ...(item.articleId ? { articleId: item.articleId } : {}),
      ...(item.magazinePieceId
        ? { magazinePieceId: item.magazinePieceId }
        : {}),
      ...(item.highlightId ? { highlightId: item.highlightId } : {}),
      title: item.title,
      ...(item.heading ? { heading: item.heading } : {}),
      ...(item.author ? { author: item.author } : {}),
      ...(item.sourceLabel ? { sourceLabel: item.sourceLabel } : {}),
      ...(item.url && !item.url.startsWith("urn:reader:")
        ? { url: item.url }
        : {}),
      readerUrl: new URL(item.href, origin).href,
      snippet: item.snippet,
      context: item.context,
      score: item.score,
      matchedChunkCount: item.matchedChunkCount,
    })),
  };
}

export async function getArticleForMcp(
  input: {
    id: string;
    kind?: "article" | "magazinePiece";
    fromLine?: number;
    maxLines?: number;
    includeHighlights?: boolean;
  },
  token: string,
): Promise<{
  id: string;
  title: string;
  url?: string;
  readerUrl: string;
  author?: string;
  source?: string;
  collection: string;
  wordCount: number;
  readProgress?: number;
  startLine: number;
  endLine: number;
  totalLines: number;
  truncated: boolean;
  content: string;
  highlights: Array<{ id: string; quote: string; color?: string }>;
}> {
  const params = new URLSearchParams({ slice: "1" });
  if (input.kind === "magazinePiece") {
    params.set("kind", "magazinePiece");
  }
  if (input.fromLine !== undefined) {
    params.set("fromLine", String(input.fromLine));
  }
  if (input.maxLines !== undefined) {
    params.set("maxLines", String(input.maxLines));
  }
  if (input.includeHighlights === false) {
    params.set("includeHighlights", "0");
  }

  const slice = await readerFetch<{
    id: string;
    articleId?: string;
    magazineIssueNumber?: number;
    magazinePieceSlug?: string;
    title: string;
    url?: string;
    author?: string;
    source?: string;
    collection: string;
    wordCount: number;
    readProgress?: number;
    startLine: number;
    endLine: number;
    totalLines: number;
    truncated: boolean;
    content: string;
    highlights: Array<{ id: string; quote: string; color?: string }>;
  }>(`/api/articles/${encodeURIComponent(input.id)}?${params.toString()}`, token);

  const origin = new URL(requireEnv("MCP_RESOURCE_URL")).origin;
  const href = slice.articleId
    ? `/read/${slice.articleId}`
    : typeof slice.magazineIssueNumber === "number"
      ? `/magazine/${slice.magazineIssueNumber}${slice.magazinePieceSlug ? `#${slice.magazinePieceSlug}` : ""}`
      : `/read/${slice.id}`;

  return {
    id: slice.id,
    title: slice.title,
    ...(slice.url && !slice.url.startsWith("urn:reader:")
      ? { url: slice.url }
      : {}),
    readerUrl: new URL(href, origin).href,
    ...(slice.author ? { author: slice.author } : {}),
    ...(slice.source ? { source: slice.source } : {}),
    collection: slice.collection,
    wordCount: slice.wordCount,
    ...(slice.readProgress !== undefined
      ? { readProgress: slice.readProgress }
      : {}),
    startLine: slice.startLine,
    endLine: slice.endLine,
    totalLines: slice.totalLines,
    truncated: slice.truncated,
    content: slice.content,
    highlights: slice.highlights,
  };
}

export async function getLibraryStatusForMcp(token: string): Promise<{
  indexedDocuments: Record<string, number>;
  pendingJobs: number;
  failedJobs: number;
  embeddingVersion: string;
  topics: string[];
  learnedTopics: string[];
  topSources: string[];
}> {
  return await readerFetch("/api/library/status", token);
}

type RawLearnedInterest = {
  _id: string;
  kind: "topic" | "source";
  key: string;
  label: string;
  sourceUrl?: string;
  feedUrl?: string;
  origin?: "reading" | "adjacent";
  rationale?: string;
  status: "candidate" | "suggested" | "active" | "muted";
  score: number;
  evidenceCount: number;
  distinctDays: number;
  lastSeenAt: number;
};

type RawPreferencesProfile = {
  persisted: boolean;
  topics: string[];
  sources: Array<{
    url: string;
    host: string;
    kind?: "feed" | "publication" | "aggregator";
    feedUrl?: string;
    lastFetchedAt?: number;
    lastError?: string;
    itemCount?: number;
  }>;
  enabled: boolean;
  briefsEnabled: boolean;
  autoLearnEnabled: boolean;
  nextRunAt: number | null;
  learned: {
    topics: RawLearnedInterest[];
    sources: RawLearnedInterest[];
  };
  adjacent: {
    topics: RawLearnedInterest[];
    sources: RawLearnedInterest[];
  };
  muted: RawLearnedInterest[];
  limits: {
    maxTopics: number;
    maxTopicLength: number;
    maxSources: number;
    maxActiveLearnedTopics: number;
    maxActiveLearnedSources: number;
    maxSuggestedPerKind: number;
  };
};

export type McpInterestItem = {
  id: string;
  kind: "topic" | "source";
  label: string;
  sourceUrl?: string;
  feedUrl?: string;
  origin?: "reading" | "adjacent";
  rationale?: string;
  status: "candidate" | "suggested" | "active" | "muted";
  score: number;
  evidenceCount: number;
  distinctDays: number;
  lastSeenAt: number;
};

export type McpPreferencesProfile = {
  persisted: boolean;
  topics: string[];
  sources: RawPreferencesProfile["sources"];
  enabled: boolean;
  briefsEnabled: boolean;
  autoLearnEnabled: boolean;
  nextRunAt: number | null;
  learned: {
    topics: McpInterestItem[];
    sources: McpInterestItem[];
  };
  adjacent: {
    topics: McpInterestItem[];
    sources: McpInterestItem[];
  };
  muted: McpInterestItem[];
  limits: RawPreferencesProfile["limits"];
};

export type McpUpdatePreferencesInput = {
  addTopics?: string[];
  removeTopics?: string[];
  replaceTopics?: string[];
  addSources?: string[];
  removeSources?: string[];
  replaceSources?: string[];
  enabled?: boolean;
  briefsEnabled?: boolean;
  autoLearnEnabled?: boolean;
};

export type McpInterestOperation = {
  action:
    | "set_learned"
    | "set_adjacent"
    | "pin"
    | "mute"
    | "unmute"
    | "remove";
  id?: string;
  kind?: "topic" | "source";
  value?: string;
  feedUrl?: string;
  rationale?: string;
  origin?: "reading" | "adjacent";
};

export type McpUpdateInterestsResult = {
  applied: Array<{
    action: McpInterestOperation["action"];
    kind: "topic" | "source";
    label: string;
    status: "active" | "suggested" | "muted" | "pinned" | "removed";
    id?: string;
  }>;
  preferences: McpPreferencesProfile;
};

function formatInterestItem(item: RawLearnedInterest): McpInterestItem {
  return {
    id: item._id,
    kind: item.kind,
    label: item.label,
    ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
    ...(item.feedUrl ? { feedUrl: item.feedUrl } : {}),
    ...(item.origin ? { origin: item.origin } : {}),
    ...(item.rationale ? { rationale: item.rationale } : {}),
    status: item.status,
    score: item.score,
    evidenceCount: item.evidenceCount,
    distinctDays: item.distinctDays,
    lastSeenAt: item.lastSeenAt,
  };
}

function formatPreferencesProfile(
  raw: RawPreferencesProfile,
): McpPreferencesProfile {
  return {
    persisted: raw.persisted,
    topics: raw.topics,
    sources: raw.sources,
    enabled: raw.enabled,
    briefsEnabled: raw.briefsEnabled,
    autoLearnEnabled: raw.autoLearnEnabled,
    nextRunAt: raw.nextRunAt,
    learned: {
      topics: raw.learned.topics.map(formatInterestItem),
      sources: raw.learned.sources.map(formatInterestItem),
    },
    adjacent: {
      topics: raw.adjacent.topics.map(formatInterestItem),
      sources: raw.adjacent.sources.map(formatInterestItem),
    },
    muted: raw.muted.map(formatInterestItem),
    limits: raw.limits,
  };
}

export async function getPreferencesForMcp(
  token: string,
): Promise<McpPreferencesProfile> {
  const raw = await readerFetch<RawPreferencesProfile>(
    "/api/preferences?includeInterests=1",
    token,
  );
  return formatPreferencesProfile(raw);
}

export async function updatePreferencesForMcp(
  input: McpUpdatePreferencesInput,
  token: string,
): Promise<McpPreferencesProfile> {
  const body = {
    ...(input.replaceTopics !== undefined ? { topics: input.replaceTopics } : {}),
    ...(input.addTopics !== undefined ? { addTopics: input.addTopics } : {}),
    ...(input.removeTopics !== undefined
      ? { removeTopics: input.removeTopics }
      : {}),
    ...(input.replaceSources !== undefined ? { urls: input.replaceSources } : {}),
    ...(input.addSources !== undefined ? { addUrls: input.addSources } : {}),
    ...(input.removeSources !== undefined
      ? { removeUrls: input.removeSources }
      : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    ...(input.briefsEnabled !== undefined
      ? { briefsEnabled: input.briefsEnabled }
      : {}),
    ...(input.autoLearnEnabled !== undefined
      ? { autoLearnEnabled: input.autoLearnEnabled }
      : {}),
  };
  const raw = await readerFetch<RawPreferencesProfile>(
    "/api/preferences?includeInterests=1",
    token,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
  );
  return formatPreferencesProfile(raw);
}

export async function updateInterestsForMcp(
  operations: McpInterestOperation[],
  token: string,
): Promise<McpUpdateInterestsResult> {
  const raw = await readerFetch<{
    applied: McpUpdateInterestsResult["applied"];
    preferences: RawPreferencesProfile;
  }>("/api/preferences/interests", token, {
    method: "POST",
    body: JSON.stringify({ operations }),
  });
  return {
    applied: raw.applied,
    preferences: formatPreferencesProfile(raw.preferences),
  };
}

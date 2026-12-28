// @vitest-environment node
import { beforeEach, afterEach, expect, test, vi } from "vitest";
vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("./save", () => ({
  listArticlesForMcp: vi.fn(async () => []),
  saveArticleForMcp: vi.fn(),
  saveTextArticleForMcp: vi.fn(),
  searchLibraryForMcp: vi.fn(async () => ({
    results: [
      {
        chunkId: "chunk_1",
        collection: "saved",
        articleId: "article_1",
        title: "SQLite WAL Replication",
        readerUrl: "https://reader.example.com/read/article_1",
        snippet: "Write-ahead logging streams durable frames.",
        context: "Saved article · sqlite.org · finished",
        score: 0.92,
        matchedChunkCount: 2,
      },
    ],
    usedVector: true,
    fallbackUsed: false,
  })),
  getArticleForMcp: vi.fn(async () => ({
    id: "article_1",
    title: "SQLite WAL Replication",
    readerUrl: "https://reader.example.com/read/article_1",
    collection: "saved",
    wordCount: 500,
    startLine: 1,
    endLine: 20,
    totalLines: 20,
    truncated: false,
    content: "Write-ahead logging streams durable frames.",
    highlights: [],
  })),
  getLibraryStatusForMcp: vi.fn(async () => ({
    indexedDocuments: { saved: 5, bookmark: 2, brief: 1, magazine: 1, highlight: 4 },
    pendingJobs: 0,
    failedJobs: 0,
    embeddingVersion: "openai:text-embedding-3-small:1024:v1",
    topics: ["Distributed systems"],
    learnedTopics: ["SQLite"],
    topSources: ["sqlite.org"],
  })),
  getPreferencesForMcp: vi.fn(async () => ({
    persisted: true,
    topics: ["Distributed systems"],
    sources: [{ url: "https://lobste.rs/", host: "lobste.rs" }],
    enabled: true,
    briefsEnabled: true,
    autoLearnEnabled: true,
    nextRunAt: null,
    learned: {
      topics: [
        {
          id: "learned_1",
          kind: "topic",
          label: "SQLite",
          status: "active",
          score: 4,
          evidenceCount: 3,
          distinctDays: 2,
          lastSeenAt: 1_700_000_000_000,
        },
      ],
      sources: [],
    },
    adjacent: {
      topics: [
        {
          id: "adj_1",
          kind: "topic",
          label: "Browser engines",
          origin: "adjacent",
          rationale: "One hop from Web dev",
          status: "suggested",
          score: 1,
          evidenceCount: 0,
          distinctDays: 0,
          lastSeenAt: 1_700_000_000_000,
        },
      ],
      sources: [],
    },
    muted: [],
    limits: {
      maxTopics: 30,
      maxTopicLength: 48,
      maxSources: 20,
      maxActiveLearnedTopics: 8,
      maxActiveLearnedSources: 5,
      maxSuggestedPerKind: 5,
    },
  })),
  updatePreferencesForMcp: vi.fn(async () => ({
    persisted: true,
    topics: ["Distributed systems", "Rust"],
    sources: [{ url: "https://lobste.rs/", host: "lobste.rs" }],
    enabled: true,
    briefsEnabled: true,
    autoLearnEnabled: true,
    nextRunAt: null,
    learned: { topics: [], sources: [] },
    adjacent: { topics: [], sources: [] },
    muted: [],
    limits: {
      maxTopics: 30,
      maxTopicLength: 48,
      maxSources: 20,
      maxActiveLearnedTopics: 8,
      maxActiveLearnedSources: 5,
      maxSuggestedPerKind: 5,
    },
  })),
  updateInterestsForMcp: vi.fn(async () => ({
    applied: [
      {
        action: "set_adjacent",
        kind: "topic",
        label: "Formal methods",
        status: "suggested",
        id: "adj_2",
      },
    ],
    preferences: {
      persisted: true,
      topics: ["Distributed systems"],
      sources: [],
      enabled: true,
      briefsEnabled: true,
      autoLearnEnabled: true,
      nextRunAt: null,
      learned: { topics: [], sources: [] },
      adjacent: { topics: [], sources: [] },
      muted: [],
      limits: {
        maxTopics: 30,
        maxTopicLength: 48,
        maxSources: 20,
        maxActiveLearnedTopics: 8,
        maxActiveLearnedSources: 5,
        maxSuggestedPerKind: 5,
      },
    },
  })),
}));
import { createReaderMcpHandler, handleMcpRequest } from "./create-handler";
import {
  getArticleForMcp,
  getLibraryStatusForMcp,
  getPreferencesForMcp,
  searchLibraryForMcp,
  updateInterestsForMcp,
  updatePreferencesForMcp,
} from "./save";
import { GET } from "../src/app/.well-known/oauth-protected-resource/api/mcp/route";
beforeEach(() => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.example.com");
  vi.stubEnv("MCP_RESOURCE_URL", "https://reader.example.com/api/mcp");
});
afterEach(() => vi.unstubAllEnvs());
test("unauthenticated MCP requests advertise the public discovery endpoint", async () => {
  const response = await handleMcpRequest(new Request("https://reader.example.com/api/mcp", { method: "POST" }));
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toContain("https://reader.example.com/.well-known/oauth-protected-resource/api/mcp");
});
test("metadata uses the configured canonical resource and issuer", async () => {
  const response = GET();
  expect(await response.json()).toMatchObject({ resource: "https://reader.example.com/api/mcp", authorization_servers: ["https://clerk.example.com"], scopes_supported: ["profile"] });
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
});

function mcpCall(body: Record<string, unknown>) {
  const request = new Request("https://reader.example.com/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
  });
  request.auth = {
    token: "oauth-token-123",
    clientId: "mcp-client",
    scopes: ["profile"],
  };
  return request;
}

test("exposes and executes search_library, get_article, and library_status over MCP", async () => {
  const handler = createReaderMcpHandler();

  const searchRes = await handler(
    mcpCall({
      method: "tools/call",
      params: {
        name: "search_library",
        arguments: {
          query: "SQLite WAL",
          searches: [{ type: "hyde", query: "durable write-ahead log streaming" }],
          collections: ["saved", "highlight"],
        },
      },
    }),
  );
  expect(await searchRes.text()).toContain("SQLite WAL Replication");
  expect(searchLibraryForMcp).toHaveBeenCalledWith(
    expect.objectContaining({
      query: "SQLite WAL",
      collections: ["saved", "highlight"],
    }),
    "oauth-token-123",
  );

  const getRes = await handler(
    mcpCall({
      method: "tools/call",
      params: {
        name: "get_article",
        arguments: { id: "article_1", fromLine: 1, maxLines: 50 },
      },
    }),
  );
  expect(await getRes.text()).toContain("Write-ahead logging streams durable frames.");
  expect(getArticleForMcp).toHaveBeenCalledWith(
    expect.objectContaining({ id: "article_1", fromLine: 1, maxLines: 50 }),
    "oauth-token-123",
  );

  const statusRes = await handler(
    mcpCall({
      method: "tools/call",
      params: { name: "library_status", arguments: {} },
    }),
  );
  expect(await statusRes.text()).toContain("Distributed systems");
  expect(getLibraryStatusForMcp).toHaveBeenCalledWith("oauth-token-123");
});

test("exposes and executes get_preferences, update_preferences, and update_interests over MCP", async () => {
  const handler = createReaderMcpHandler();

  const listRes = await handler(mcpCall({ method: "tools/list", params: {} }));
  const listText = await listRes.text();
  expect(listText).toContain("get_preferences");
  expect(listText).toContain("update_preferences");
  expect(listText).toContain("update_interests");

  const getRes = await handler(
    mcpCall({
      method: "tools/call",
      params: { name: "get_preferences", arguments: {} },
    }),
  );
  const getText = await getRes.text();
  expect(getText).toContain("Browser engines");
  expect(getPreferencesForMcp).toHaveBeenCalledWith("oauth-token-123");

  const emptyPatchRes = await handler(
    mcpCall({
      method: "tools/call",
      params: { name: "update_preferences", arguments: {} },
    }),
  );
  expect(await emptyPatchRes.text()).toContain(
    "Provide at least one preference field to update.",
  );

  const patchRes = await handler(
    mcpCall({
      method: "tools/call",
      params: {
        name: "update_preferences",
        arguments: { addTopics: ["Rust"], briefsEnabled: true },
      },
    }),
  );
  expect(await patchRes.text()).toContain("Rust");
  expect(updatePreferencesForMcp).toHaveBeenCalledWith(
    { addTopics: ["Rust"], briefsEnabled: true },
    "oauth-token-123",
  );

  const interestsRes = await handler(
    mcpCall({
      method: "tools/call",
      params: {
        name: "update_interests",
        arguments: {
          operations: [
            {
              action: "set_adjacent",
              kind: "topic",
              value: "Formal methods",
              rationale: "Pairs well with distributed systems",
            },
          ],
        },
      },
    }),
  );
  expect(await interestsRes.text()).toContain("Formal methods");
  expect(updateInterestsForMcp).toHaveBeenCalledWith(
    [
      {
        action: "set_adjacent",
        kind: "topic",
        value: "Formal methods",
        rationale: "Pairs well with distributed systems",
      },
    ],
    "oauth-token-123",
  );
});

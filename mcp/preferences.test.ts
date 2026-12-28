// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
import { createReaderMcpHandler } from "./create-handler";

function mcpCall(name: string, args: Record<string, unknown>) {
  const request = new Request("https://reader.example.com/api/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  request.auth = {
    token: "oauth-pref-token",
    clientId: "chatgpt",
    scopes: ["profile"],
  };
  return request;
}

const rawProfile = {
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
        _id: "li_1",
        kind: "topic",
        key: "sqlite",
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
        _id: "li_2",
        kind: "topic",
        key: "browser engines",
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
};

beforeEach(() => {
  vi.stubEnv("MCP_RESOURCE_URL", "https://reader.example.com/api/mcp");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("preferences and interests MCP tools forward OAuth bearer tokens, map payloads, and normalize _id to id", async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/preferences?includeInterests=1") && !init?.method) {
      return Response.json(rawProfile);
    }
    if (
      url.endsWith("/api/preferences?includeInterests=1") &&
      init?.method === "PATCH"
    ) {
      return Response.json({
        ...rawProfile,
        topics: ["Distributed systems", "Rust"],
      });
    }
    if (
      url.endsWith("/api/preferences/interests") &&
      init?.method === "POST"
    ) {
      return Response.json({
        applied: [
          {
            action: "mute",
            kind: "topic",
            label: "Crypto",
            status: "muted",
            id: "li_3",
          },
        ],
        preferences: rawProfile,
      });
    }
    return Response.json({ error: "Unexpected route" }, { status: 500 });
  });
  vi.stubGlobal("fetch", fetchMock);

  const handler = createReaderMcpHandler();

  const getRes = await handler(mcpCall("get_preferences", {}));
  const getBody = await getRes.text();
  expect(getBody).toContain('\\"id\\": \\"li_1\\"');
  expect(getBody).toContain("Browser engines");
  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    "https://reader.example.com/api/preferences?includeInterests=1",
    expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: "Bearer oauth-pref-token",
      }),
    }),
  );

  const patchRes = await handler(
    mcpCall("update_preferences", {
      addTopics: ["Rust"],
      addSources: ["https://jvns.ca/"],
      removeSources: ["lobste.rs"],
    }),
  );
  expect(await patchRes.text()).toContain("Rust");
  const patchInit = fetchMock.mock.calls[1]?.[1] as RequestInit | undefined;
  expect(JSON.parse(String(patchInit?.body))).toEqual({
    addTopics: ["Rust"],
    addUrls: ["https://jvns.ca/"],
    removeUrls: ["lobste.rs"],
  });

  const interestRes = await handler(
    mcpCall("update_interests", {
      operations: [{ action: "mute", kind: "topic", value: "Crypto" }],
    }),
  );
  expect(await interestRes.text()).toContain("Crypto");
  expect(fetchMock).toHaveBeenNthCalledWith(
    3,
    "https://reader.example.com/api/preferences/interests",
    expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({
        Authorization: "Bearer oauth-pref-token",
      }),
    }),
  );
  const interestInit = fetchMock.mock.calls[2]?.[1] as RequestInit | undefined;
  expect(JSON.parse(String(interestInit?.body))).toEqual({
    operations: [{ action: "mute", kind: "topic", value: "Crypto" }],
  });
});

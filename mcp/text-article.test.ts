// @vitest-environment node
import { expect, test, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
import { createReaderMcpHandler } from "./create-handler";

test("saving conversation text forwards identity, escapes markup and returns the private Reader link", async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test.convex.cloud");
  vi.stubEnv("MCP_RESOURCE_URL", "https://reader.example.com/api/mcp");
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({
      id: "saved-id",
      url: "urn:reader:text:abc",
      title: "An idea",
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  try {
    const request = new Request("https://reader.example.com/api/mcp", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {
        name: "save_text_article", arguments: { title: "An idea", content: "First line.\n\n<script>alert(1)</script>" },
      } }),
    });
    request.auth = { token: "user-access-token", clientId: "client", scopes: ["profile"] };
    const response = await createReaderMcpHandler()(request);
    expect(await response.text()).toContain("https://reader.example.com/read/saved-id");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://reader.example.com/api/articles",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer user-access-token" }),
      }),
    );
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(JSON.parse(String(init?.body))).toEqual(expect.objectContaining({
      title: "An idea",
      source: "ChatGPT",
      bodyHtml: "<p>First line.</p><p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
      url: expect.stringMatching(/^urn:reader:text:[a-f0-9]{64}$/),
    }));
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

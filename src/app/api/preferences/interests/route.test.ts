import { beforeEach, describe, expect, test, vi } from "vitest";

const readLearnedInterestsMock = vi.fn();
const applyInterestOperationsMock = vi.fn();
const convexForRequestMock = vi.fn();

vi.mock("@/lib/reader-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reader-server")>();
  return {
    ...actual,
    readLearnedInterests: (...args: unknown[]) =>
      readLearnedInterestsMock(...args),
    applyInterestOperations: (...args: unknown[]) =>
      applyInterestOperationsMock(...args),
  };
});

vi.mock("@/lib/convex-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/convex-request")>();
  return {
    ...actual,
    convexForRequest: (...args: unknown[]) => convexForRequestMock(...args),
  };
});

import { GET, POST } from "./route";

describe("/api/preferences/interests", () => {
  beforeEach(() => {
    readLearnedInterestsMock.mockReset();
    applyInterestOperationsMock.mockReset();
    convexForRequestMock.mockReset();
    convexForRequestMock.mockResolvedValue({ fakeConvex: true });
  });

  test("GET returns learned interests snapshot", async () => {
    readLearnedInterestsMock.mockResolvedValue({
      topics: [],
      sources: [],
      suggestedTopics: [],
      suggestedSources: [],
      muted: [],
    });

    const res = await GET(
      new Request("https://reader.example.com/api/preferences/interests"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      topics: [],
      sources: [],
      suggestedTopics: [],
      suggestedSources: [],
      muted: [],
    });
  });

  test("POST validates interest operations and delegates to applyInterestOperations", async () => {
    const badAction = await POST(
      new Request("https://reader.example.com/api/preferences/interests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operations: [{ action: "destroy_all", kind: "topic", value: "AI" }],
        }),
      }),
    );
    expect(badAction.status).toBe(400);

    const missingTarget = await POST(
      new Request("https://reader.example.com/api/preferences/interests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operations: [{ action: "set_adjacent", kind: "topic" }],
        }),
      }),
    );
    expect(missingTarget.status).toBe(400);

    applyInterestOperationsMock.mockResolvedValue({
      applied: [
        {
          action: "set_adjacent",
          kind: "topic",
          label: "Browser engines",
          status: "suggested",
          id: "interest_1",
        },
      ],
      preferences: {
        persisted: true,
        topics: ["Web dev"],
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
    });

    const okRes = await POST(
      new Request("https://reader.example.com/api/preferences/interests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operations: [
            {
              action: "set_adjacent",
              kind: "topic",
              value: "Browser engines",
              rationale: "One hop from Web dev",
            },
          ],
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(applyInterestOperationsMock).toHaveBeenCalledWith(
      { fakeConvex: true },
      [
        {
          action: "set_adjacent",
          kind: "topic",
          value: "Browser engines",
          rationale: "One hop from Web dev",
        },
      ],
    );
    expect(await okRes.json()).toMatchObject({
      applied: [{ action: "set_adjacent", label: "Browser engines" }],
    });
  });
});

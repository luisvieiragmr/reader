import { beforeEach, describe, expect, test, vi } from "vitest";

const readPreferencesMock = vi.fn();
const readPreferencesProfileMock = vi.fn();
const patchPreferencesMock = vi.fn();
const readLearnedInterestsMock = vi.fn();
const convexForRequestMock = vi.fn();

vi.mock("@/lib/reader-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reader-server")>();
  return {
    ...actual,
    readPreferences: (...args: unknown[]) => readPreferencesMock(...args),
    readPreferencesProfile: (...args: unknown[]) =>
      readPreferencesProfileMock(...args),
    patchPreferences: (...args: unknown[]) => patchPreferencesMock(...args),
    readLearnedInterests: (...args: unknown[]) =>
      readLearnedInterestsMock(...args),
  };
});

vi.mock("@/lib/convex-request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/convex-request")>();
  return {
    ...actual,
    convexForRequest: (...args: unknown[]) => convexForRequestMock(...args),
  };
});

import { GET, PATCH } from "./route";

describe("/api/preferences", () => {
  beforeEach(() => {
    readPreferencesMock.mockReset();
    readPreferencesProfileMock.mockReset();
    patchPreferencesMock.mockReset();
    readLearnedInterestsMock.mockReset();
    convexForRequestMock.mockReset();
    convexForRequestMock.mockResolvedValue({ fakeConvex: true });
  });

  test("GET returns plain preferences by default and full profile when includeInterests=1", async () => {
    readPreferencesMock.mockResolvedValue({
      persisted: true,
      topics: ["AI"],
      sources: [],
      enabled: true,
      briefsEnabled: true,
      autoLearnEnabled: true,
      nextRunAt: null,
    });
    readPreferencesProfileMock.mockResolvedValue({
      persisted: true,
      topics: ["AI"],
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
    });

    const plainRes = await GET(
      new Request("https://reader.example.com/api/preferences"),
    );
    expect(plainRes.status).toBe(200);
    expect(await plainRes.json()).toMatchObject({ topics: ["AI"] });
    expect(readPreferencesMock).toHaveBeenCalledTimes(1);

    const fullRes = await GET(
      new Request("https://reader.example.com/api/preferences?includeInterests=1"),
    );
    expect(fullRes.status).toBe(200);
    expect(await fullRes.json()).toMatchObject({
      topics: ["AI"],
      learned: { topics: [], sources: [] },
      adjacent: { topics: [], sources: [] },
    });
    expect(readPreferencesProfileMock).toHaveBeenCalledTimes(1);
  });

  test("PATCH validates patch fields, maps aliases, and returns profile when includeInterests=1", async () => {
    const emptyRes = await PATCH(
      new Request("https://reader.example.com/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(emptyRes.status).toBe(400);

    const conflictRes = await PATCH(
      new Request("https://reader.example.com/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          replaceTopics: ["Rust"],
          addTopics: ["Go"],
        }),
      }),
    );
    expect(conflictRes.status).toBe(400);

    patchPreferencesMock.mockResolvedValue({
      persisted: true,
      topics: ["AI", "Rust"],
      sources: [{ url: "https://jvns.ca/", host: "jvns.ca" }],
      enabled: true,
      briefsEnabled: false,
      autoLearnEnabled: true,
      nextRunAt: null,
    });
    readLearnedInterestsMock.mockResolvedValue({
      topics: [],
      sources: [],
      suggestedTopics: [],
      suggestedSources: [],
      muted: [],
    });

    const okRes = await PATCH(
      new Request(
        "https://reader.example.com/api/preferences?includeInterests=1",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            addTopics: ["Rust"],
            addSources: ["jvns.ca"],
            briefsEnabled: false,
          }),
        },
      ),
    );
    expect(okRes.status).toBe(200);
    expect(patchPreferencesMock).toHaveBeenCalledWith(
      { fakeConvex: true },
      {
        addTopics: ["Rust"],
        addUrls: ["jvns.ca"],
        briefsEnabled: false,
      },
    );
    expect(await okRes.json()).toMatchObject({
      topics: ["AI", "Rust"],
      briefsEnabled: false,
      learned: { topics: [], sources: [] },
      adjacent: { topics: [], sources: [] },
      muted: [],
    });
  });
});

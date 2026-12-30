import type { ConvexHttpClient } from "convex/browser";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";

const searchFindsDetailedMock = vi.fn();
const extractArticleMock = vi.fn();

vi.mock("../../shared/search-finds", () => ({
  searchFindsDetailed: (...args: unknown[]) => searchFindsDetailedMock(...args),
}));

vi.mock("./extract-article", () => ({
  extractArticle: (...args: unknown[]) => extractArticleMock(...args),
}));

import {
  collectSearch,
  dismissFind,
  parsePreferences,
  readBriefProvenance,
  readBriefs,
  readDevBackgroundCronControl,
  readDevMagazineCronControl,
  saveFind,
  setArticleSaved,
  setDevBackgroundCronEnabled,
  setDevMagazineCronEnabled,
} from "./reader-server";

function mockConvex() {
  const query = vi.fn();
  const mutation = vi.fn();
  return {
    query,
    mutation,
    client: { query, mutation } as unknown as ConvexHttpClient,
  };
}

describe("parsePreferences", () => {
  test("accepts omitted and boolean briefsEnabled and rejects non-boolean values", () => {
    expect(
      parsePreferences({
        topics: ["AI"],
        enabled: true,
        urls: ["https://simonwillison.net/"],
      }),
    ).toEqual({
      topics: ["AI"],
      enabled: true,
      urls: ["https://simonwillison.net/"],
    });

    expect(
      parsePreferences({
        topics: ["AI"],
        enabled: true,
        briefsEnabled: false,
        autoLearnEnabled: false,
        urls: ["https://simonwillison.net/"],
      }),
    ).toEqual({
      topics: ["AI"],
      enabled: true,
      briefsEnabled: false,
      autoLearnEnabled: false,
      urls: ["https://simonwillison.net/"],
    });

    expect(() =>
      parsePreferences({
        topics: ["AI"],
        enabled: true,
        autoLearnEnabled: "yes",
        urls: ["https://simonwillison.net/"],
      }),
    ).toThrow("Invalid auto-learn flag.");

    expect(() =>
      parsePreferences({
        topics: ["AI"],
        enabled: true,
        briefsEnabled: "yes",
        urls: ["https://simonwillison.net/"],
      }),
    ).toThrow("Invalid briefs flag.");
  });
});

describe("collectSearch", () => {
  const originalEnv = process.env.NODE_ENV;
  const originalExa = process.env.EXA_API_KEY;
  const originalOpenAi = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    searchFindsDetailedMock.mockReset();
    extractArticleMock.mockReset();
  });

  afterEach(() => {
    vi.stubEnv("NODE_ENV", originalEnv ?? "test");
    if (originalExa === undefined) {
      delete process.env.EXA_API_KEY;
    } else {
      process.env.EXA_API_KEY = originalExa;
    }
    if (originalOpenAi === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalOpenAi;
    }
  });

  test("force=false schedules async collection via claimCollect without blocking on search", async () => {
    const { client, mutation } = mockConvex();
    mutation.mockResolvedValue({ scheduled: true });

    const result = await collectSearch(client, { force: false });

    expect(result).toEqual({ added: 0, scheduled: true, async: true });
    expect(mutation).toHaveBeenCalledWith(api.settings.claimCollect, {});
    expect(searchFindsDetailedMock).not.toHaveBeenCalled();
  });

  test("force=true in development runs searchFindsDetailed, persists source health, dedups knownUrls except pending, and forwards scores", async () => {
    vi.stubEnv("NODE_ENV", "development");
    process.env.EXA_API_KEY = "exa-dev";
    process.env.OPENAI_API_KEY = "openai-dev";

    const { client, query, mutation } = mockConvex();
    query.mockImplementation(async (ref: FunctionReference<"query">) => {
      const name = getFunctionName(ref);
      if (name === getFunctionName(api.settings.discoveryConfig)) {
        return {
          topics: ["AI"],
          mutedTopics: [],
          sources: [
            { url: "https://simonwillison.net/", host: "simonwillison.net" },
          ],
        };
      }
      if (name === getFunctionName(api.finds.knownUrls)) {
        return [
          "https://simonwillison.net/2026/known/",
          "https://simonwillison.net/2026/pending/",
        ];
      }
      if (name === getFunctionName(api.finds.hostAffinity)) {
        return { "simonwillison.net": 2 };
      }
      if (name === getFunctionName(api.finds.pending)) {
        return ["https://simonwillison.net/2026/pending/"];
      }
      throw new Error(`Unexpected query: ${name}`);
    });

    mutation.mockImplementation(async (ref: FunctionReference<"mutation">) => {
      const name = getFunctionName(ref);
      if (name === getFunctionName(api.settings.recordSourceStatus)) {
        return { updated: 1 };
      }
      if (name === getFunctionName(api.finds.storeExtracted)) {
        return { added: true, articleId: "article_1" };
      }
      throw new Error(`Unexpected mutation: ${name}`);
    });

    searchFindsDetailedMock.mockResolvedValue({
      articles: [
        {
          url: "https://simonwillison.net/2026/known/",
          title: "Known",
          host: "simonwillison.net",
          score: 0.99,
        },
        {
          url: "https://simonwillison.net/2026/fresh/",
          title: "Fresh",
          host: "simonwillison.net",
          score: 0.88,
        },
      ],
      sourceUpdates: [
        {
          url: "https://simonwillison.net/",
          kind: "publication",
          feedUrl: "https://simonwillison.net/atom/everything/",
          lastFetchedAt: 1_760_000_000_000,
          itemCount: 4,
        },
      ],
    });

    extractArticleMock.mockImplementation(async (url: string) => ({
      url,
      title: `Title for ${url}`,
      bodyHtml: "<p>Body</p>",
      wordCount: 400,
    }));

    const result = await collectSearch(client, { force: true });
    expect(result).toEqual({ added: 2, scheduled: true, async: false });

    expect(searchFindsDetailedMock).toHaveBeenCalledWith({
      apiKey: "exa-dev",
      openaiApiKey: "openai-dev",
      topics: ["AI"],
      sources: [{ url: "https://simonwillison.net/", host: "simonwillison.net" }],
      hostAffinity: { "simonwillison.net": 2 },
      knownUrls: ["https://simonwillison.net/2026/known/"],
    });

    expect(mutation).toHaveBeenCalledWith(api.settings.recordSourceStatus, {
      updates: [
        {
          url: "https://simonwillison.net/",
          kind: "publication",
          feedUrl: "https://simonwillison.net/atom/everything/",
          lastFetchedAt: 1_760_000_000_000,
          lastError: null,
          itemCount: 4,
        },
      ],
    });

    const extractedUrls = extractArticleMock.mock.calls.map((call) => call[0]);
    expect(extractedUrls).toEqual(
      expect.arrayContaining([
        "https://simonwillison.net/2026/fresh/",
        "https://simonwillison.net/2026/pending/",
      ]),
    );
    expect(extractedUrls).not.toContain(
      "https://simonwillison.net/2026/known/",
    );

    expect(mutation).toHaveBeenCalledWith(
      api.finds.storeExtracted,
      expect.objectContaining({
        url: "https://simonwillison.net/2026/fresh/",
        score: 0.88,
      }),
    );
  });

  test("force=true outside development rejects with 403", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { client } = mockConvex();

    await expect(collectSearch(client, { force: true })).rejects.toThrow(
      "Finding articles by hand is only available in development.",
    );
  });
});

describe("find actions and brief readers", () => {
  beforeEach(() => {
    extractArticleMock.mockReset();
  });

  test("dismissFind delegates to api.finds.dismiss", async () => {
    const { client, mutation } = mockConvex();
    mutation.mockResolvedValue(null);

    await dismissFind(client, "find_123");
    expect(mutation).toHaveBeenCalledWith(api.finds.dismiss, {
      id: "find_123",
    });
  });

  test("setArticleSaved delegates to api.articles.setSaved, kicks indexing, and validates id", async () => {
    const query = vi.fn();
    const mutation = vi.fn().mockResolvedValue({ saved: true, origin: "saved" });
    const action = vi.fn().mockResolvedValue(null);
    const client = { query, mutation, action } as unknown as ConvexHttpClient;

    await expect(setArticleSaved(client, "   ", true)).rejects.toThrow(
      "Invalid article.",
    );
    expect(mutation).not.toHaveBeenCalled();

    const result = await setArticleSaved(client, "article_123", true);
    expect(result).toEqual({ saved: true, origin: "saved" });
    expect(mutation).toHaveBeenCalledWith(api.articles.setSaved, {
      id: "article_123",
      saved: true,
    });
    expect(action).toHaveBeenCalledWith(api.searchAction.kickIndexing, {
      limit: 2,
    });
  });

  test("saveFind uses fast promotion when articleId exists and falls back to extraction when needsFetch", async () => {
    const { client, mutation } = mockConvex();

    mutation.mockResolvedValueOnce({ articleId: "article_existing", needsFetch: false });
    expect(await saveFind(client, "find_1")).toEqual({ id: "article_existing" });
    expect(extractArticleMock).not.toHaveBeenCalled();

    mutation.mockResolvedValueOnce({ articleId: null, needsFetch: true });
    mutation.mockResolvedValueOnce("article_fetched");
    mutation.mockResolvedValueOnce({ articleId: "article_fetched", needsFetch: false });
    extractArticleMock.mockResolvedValueOnce({
      url: "https://example.com/post",
      title: "Fetched Post",
      bodyHtml: "<p>Body</p>",
      wordCount: 300,
    });
    expect(
      await saveFind(client, "find_2", "https://example.com/post"),
    ).toEqual({ id: "article_fetched" });
    expect(extractArticleMock).toHaveBeenCalledWith("https://example.com/post");
    expect(mutation).toHaveBeenLastCalledWith(api.finds.save, {
      id: "find_2",
      articleId: "article_fetched",
    });

    mutation.mockResolvedValueOnce({ articleId: null, needsFetch: true });
    expect(await saveFind(client, "find_3")).toEqual({ id: null });
  });

  test("readBriefs and readBriefProvenance query Convex directly", async () => {
    const { client, query } = mockConvex();
    query.mockResolvedValueOnce([{ _id: "brief_1", title: "Brief 1" }]);
    query.mockResolvedValueOnce({
      subject: "SQLite WAL",
      supportArticles: [],
    });

    expect(await readBriefs(client)).toEqual([
      { _id: "brief_1", title: "Brief 1" },
    ]);
    expect(query).toHaveBeenCalledWith(api.articles.listBriefs, {});

    expect(await readBriefProvenance(client, "brief_1")).toEqual({
      subject: "SQLite WAL",
      supportArticles: [],
    });
    expect(query).toHaveBeenCalledWith(api.research.briefProvenance, {
      articleId: "brief_1",
    });
  });
});

describe("dev magazine cron controls", () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    vi.stubEnv("NODE_ENV", originalEnv ?? "test");
  });

  test("returns null and rejects writes outside development", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { client, query, mutation } = mockConvex();

    expect(await readDevMagazineCronControl(client)).toBeNull();
    expect(query).not.toHaveBeenCalled();

    await expect(setDevMagazineCronEnabled(client, false)).rejects.toThrow(
      "Developer controls are only available in development.",
    );
    expect(mutation).not.toHaveBeenCalled();
  });

  test("reads and toggles dev magazine cron in development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { client, query, mutation } = mockConvex();
    query.mockResolvedValueOnce({ available: true, enabled: true });
    mutation.mockResolvedValueOnce({ enabled: false });

    expect(await readDevMagazineCronControl(client)).toEqual({
      available: true,
      enabled: true,
    });
    expect(query).toHaveBeenCalledWith(api.magazine.getDevCronControl, {});

    expect(await setDevMagazineCronEnabled(client, false)).toEqual({
      enabled: false,
    });
    expect(mutation).toHaveBeenCalledWith(api.magazine.setDevCronEnabled, {
      enabled: false,
    });
  });

  test("gates and toggles dev background crons only in development", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const prod = mockConvex();
    expect(await readDevBackgroundCronControl(prod.client)).toBeNull();
    expect(prod.query).not.toHaveBeenCalled();
    await expect(setDevBackgroundCronEnabled(prod.client, true)).rejects.toThrow(
      "Developer controls are only available in development.",
    );

    vi.stubEnv("NODE_ENV", "development");
    const dev = mockConvex();
    dev.query.mockResolvedValueOnce({ available: true, enabled: false });
    dev.mutation.mockResolvedValueOnce({ enabled: true });

    expect(await readDevBackgroundCronControl(dev.client)).toEqual({
      available: true,
      enabled: false,
    });
    expect(dev.query).toHaveBeenCalledWith(
      api.maintenance.getDevBackgroundCronControl,
      {},
    );

    expect(await setDevBackgroundCronEnabled(dev.client, true)).toEqual({
      enabled: true,
    });
    expect(dev.mutation).toHaveBeenCalledWith(
      api.maintenance.setDevBackgroundCronEnabled,
      { enabled: true },
    );
  });
});

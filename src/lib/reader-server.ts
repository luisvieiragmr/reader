import type { ConvexHttpClient } from "convex/browser";
import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import { extractArticle } from "@/lib/extract-article";
import { materializeFinds } from "@/lib/materialize-finds";
import {
  convexForViewer,
  HttpError,
} from "@/lib/convex-request";
import type {
  ArticleDetail,
  ArticleSummary,
  FindSummary,
  Preferences,
} from "@/lib/reader-api";
import { searchFinds } from "../../shared/search-finds";

export type PreferenceInput = {
  topics: string[];
  enabled: boolean;
  urls: string[];
};

export type FindInput = {
  url: string;
  title: string;
  excerpt?: string;
  publishedAt?: number;
};

export type ViewerSession =
  | { status: "ready"; convex: ConvexHttpClient }
  | { status: "signed-out" }
  | { status: "missing-convex-token" };

/** Clerk session for a server page. Does not accept an MCP bearer token. */
export async function openViewer(): Promise<ViewerSession> {
  try {
    return { status: "ready", convex: await convexForViewer() };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      if (error.message.startsWith("Missing Convex auth token")) {
        return { status: "missing-convex-token" };
      }
      return { status: "signed-out" };
    }
    throw error;
  }
}

export function parsePreferences(body: unknown): PreferenceInput {
  if (!body || typeof body !== "object") {
    throw new HttpError("Invalid preferences.", 400);
  }
  const record = body as Record<string, unknown>;
  if (
    !Array.isArray(record.topics) ||
    !record.topics.every((topic) => typeof topic === "string")
  ) {
    throw new HttpError("Invalid topics.", 400);
  }
  if (typeof record.enabled !== "boolean") {
    throw new HttpError("Invalid enabled flag.", 400);
  }
  if (
    !Array.isArray(record.urls) ||
    !record.urls.every((url) => typeof url === "string")
  ) {
    throw new HttpError("Invalid links.", 400);
  }
  return {
    topics: record.topics,
    enabled: record.enabled,
    urls: record.urls,
  };
}

export async function readPreferences(
  convex: ConvexHttpClient,
): Promise<Preferences> {
  const [settings, persisted] = await Promise.all([
    convex.query(api.settings.get, {}),
    convex.query(api.settings.exists, {}),
  ]);
  return { ...settings, persisted };
}

export async function createPreferences(
  convex: ConvexHttpClient,
  input: PreferenceInput,
): Promise<Preferences> {
  const saved = await convex.mutation(api.settings.create, input);
  return { ...saved, persisted: true };
}

export async function updatePreferences(
  convex: ConvexHttpClient,
  input: PreferenceInput,
): Promise<Preferences> {
  const saved = await convex.mutation(api.settings.update, input);
  return { ...saved, persisted: true };
}

export async function deletePreferences(convex: ConvexHttpClient): Promise<void> {
  await convex.mutation(api.settings.remove, {});
}

export async function readFinds(convex: ConvexHttpClient): Promise<FindSummary[]> {
  return await convex.query(api.finds.list, {});
}

export function parseFindItems(body: unknown): FindInput[] | null {
  if (!body || typeof body !== "object" || !("items" in body)) {
    return null;
  }
  const items = (body as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    throw new HttpError("Invalid finds.", 400);
  }
  return items.map((item) => {
    if (!item || typeof item !== "object") {
      throw new HttpError("Invalid finds.", 400);
    }
    const record = item as Record<string, unknown>;
    if (typeof record.url !== "string" || typeof record.title !== "string") {
      throw new HttpError("Invalid finds.", 400);
    }
    const excerpt = typeof record.excerpt === "string" ? record.excerpt : undefined;
    const publishedAt =
      typeof record.publishedAt === "number" ? record.publishedAt : undefined;
    return {
      url: record.url,
      title: record.title,
      ...(excerpt ? { excerpt } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
    };
  });
}

export async function storeFinds(convex: ConvexHttpClient, items: FindInput[]) {
  return await convex.mutation(api.finds.store, { items });
}

export async function openPendingFinds(
  convex: ConvexHttpClient,
): Promise<{ added: number }> {
  const pending = await convex.query(api.finds.pending, {});
  const added = await materializeFinds(pending, (article) =>
    convex.mutation(api.finds.storeExtracted, article),
  );
  return { added };
}

export async function readArticles(
  convex: ConvexHttpClient,
): Promise<ArticleSummary[]> {
  return await convex.query(api.articles.list, {});
}

export async function readLatestBrief(
  convex: ConvexHttpClient,
): Promise<ArticleSummary | null> {
  return await convex.query(api.articles.latestBrief, {});
}

export async function readArticle(
  convex: ConvexHttpClient,
  id: string,
): Promise<ArticleDetail | null> {
  return await convex.query(api.articles.get, {
    id: id as Id<"articles">,
  });
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function directArticle(body: Record<string, unknown>) {
  if (
    typeof body.url !== "string" ||
    typeof body.title !== "string" ||
    typeof body.bodyHtml !== "string" ||
    typeof body.wordCount !== "number"
  ) {
    return null;
  }
  const author = optionalString(body.author);
  const source = optionalString(body.source);
  const excerpt = optionalString(body.excerpt);
  const imageUrl = optionalString(body.imageUrl);
  const publishedAt = typeof body.publishedAt === "number" ? body.publishedAt : undefined;
  return {
    url: body.url,
    title: body.title,
    bodyHtml: body.bodyHtml,
    wordCount: body.wordCount,
    ...(author ? { author } : {}),
    ...(source ? { source } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(publishedAt !== undefined ? { publishedAt } : {}),
  };
}

export async function saveSubmittedArticle(
  convex: ConvexHttpClient,
  body: unknown,
): Promise<{ id: string; url: string; title: string }> {
  if (!body || typeof body !== "object") {
    throw new HttpError("Send a URL or an article to save.", 400);
  }
  const record = body as Record<string, unknown>;
  const direct = directArticle(record);
  const article =
    direct ?? (typeof record.url === "string" ? await extractArticle(record.url) : null);
  if (!article) {
    throw new HttpError("Send a URL or an article to save.", 400);
  }
  const id = await convex.mutation(api.articles.save, article);
  return { id, url: article.url, title: article.title };
}

function parseEngagement(body: unknown): {
  articleId: Id<"articles">;
  opened: boolean;
  dwellMs: number;
  maxProgress: number;
} {
  if (!body || typeof body !== "object") {
    throw new HttpError("Invalid engagement.", 400);
  }
  const record = body as Record<string, unknown>;
  if (typeof record.articleId !== "string" || !record.articleId) {
    throw new HttpError("Invalid article.", 400);
  }
  if (typeof record.opened !== "boolean") {
    throw new HttpError("Invalid engagement.", 400);
  }
  if (typeof record.dwellMs !== "number" || typeof record.maxProgress !== "number") {
    throw new HttpError("Invalid engagement.", 400);
  }
  return {
    articleId: record.articleId as Id<"articles">,
    opened: record.opened,
    dwellMs: record.dwellMs,
    maxProgress: record.maxProgress,
  };
}

export async function recordEngagement(
  convex: ConvexHttpClient,
  body: unknown,
): Promise<void> {
  await convex.mutation(api.engagement.record, parseEngagement(body));
}

async function searchAndStore(convex: ConvexHttpClient): Promise<number> {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) {
    throw new Error("EXA_API_KEY is missing.");
  }
  const settings = await convex.query(api.settings.get, {});
  if (settings.topics.length === 0 || settings.sources.length === 0) {
    throw new Error("Add topics and links, then save them.");
  }
  const articles = await searchFinds({
    apiKey,
    topics: settings.topics,
    sources: settings.sources,
  });
  const pending = await convex.query(api.finds.pending, {});
  return await materializeFinds(
    [...articles.map((article) => article.url), ...pending],
    (article) => convex.mutation(api.finds.storeExtracted, article),
  );
}

export async function collectSearch(
  convex: ConvexHttpClient,
  options: { force: boolean },
): Promise<{ added: number; scheduled: boolean }> {
  if (options.force && process.env.NODE_ENV !== "development") {
    throw new HttpError(
      "Finding articles by hand is only available in development.",
      403,
    );
  }
  if (!options.force) {
    const claim = await convex.mutation(api.settings.claimSearch, {});
    if (!claim.scheduled || claim.nextRunAt === null) {
      return { added: 0, scheduled: false };
    }
    try {
      const added = await searchAndStore(convex);
      return { added, scheduled: true };
    } catch (error) {
      await convex
        .mutation(api.settings.noteSearchFailure, {
          expectedNextRunAt: claim.nextRunAt,
        })
        .catch(() => undefined);
      throw error;
    }
  }

  const added = await searchAndStore(convex);
  return { added, scheduled: true };
}

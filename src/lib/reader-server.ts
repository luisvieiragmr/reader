import type { ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import { ArticleSizeError } from "@/lib/article-document";
import { extractArticle } from "@/lib/extract-article";
import { extractArticleViaExa } from "@/lib/extract-article-exa";
import { materializeFinds } from "@/lib/materialize-finds";
import {
  convexForViewer,
  HttpError,
} from "@/lib/convex-request";
import type {
  AppliedInterestOutcome,
  ArticleDetail,
  ArticleHighlight,
  ArticleSlice,
  ArticleSummary,
  BriefProvenance,
  BriefSummary,
  DevMagazineCronControl,
  FindSummary,
  FindVote,
  HighlightColor,
  InterestAction,
  InterestOperation,
  InterestOperationsResponse,
  LearnedInterestsSnapshot,
  LibrarySearchResponse,
  LibraryStatus,
  MagazinePieceHighlights,
  PreferencePatchInput,
  Preferences,
  ReadingPreferencesProfile,
  RelatedDocument,
  SavedHighlight,
  SearchCollection,
  TypedSubQuery,
  XConnectionStatus,
} from "@/lib/reader-api";
import type { SourceFetchUpdate } from "../../shared/feed-discovery";
import {
  MAX_ACTIVE_LEARNED_SOURCES,
  MAX_ACTIVE_LEARNED_TOPICS,
} from "../../shared/interest-learning";
import { searchFindsDetailed } from "../../shared/search-finds";
import {
  MAX_SOURCES,
  MAX_TOPIC_LENGTH,
  MAX_TOPICS,
  normalizeSourceUrl,
} from "../../shared/settings";

export type PreferenceInput = {
  topics: string[];
  enabled: boolean;
  briefsEnabled?: boolean;
  autoLearnEnabled?: boolean;
  urls: string[];
};

export type FindInput = {
  url: string;
  title: string;
  excerpt?: string;
  publishedAt?: number;
  score?: number;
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
    "briefsEnabled" in record &&
    record.briefsEnabled !== undefined &&
    typeof record.briefsEnabled !== "boolean"
  ) {
    throw new HttpError("Invalid briefs flag.", 400);
  }
  if (
    "autoLearnEnabled" in record &&
    record.autoLearnEnabled !== undefined &&
    typeof record.autoLearnEnabled !== "boolean"
  ) {
    throw new HttpError("Invalid auto-learn flag.", 400);
  }
  if (
    !Array.isArray(record.urls) ||
    !record.urls.every((url) => typeof url === "string")
  ) {
    throw new HttpError("Invalid links.", 400);
  }
  const briefsEnabled =
    typeof record.briefsEnabled === "boolean"
      ? record.briefsEnabled
      : undefined;
  const autoLearnEnabled =
    typeof record.autoLearnEnabled === "boolean"
      ? record.autoLearnEnabled
      : undefined;
  return {
    topics: record.topics,
    enabled: record.enabled,
    ...(briefsEnabled !== undefined ? { briefsEnabled } : {}),
    ...(autoLearnEnabled !== undefined ? { autoLearnEnabled } : {}),
    urls: record.urls,
  };
}

const MAX_SUGGESTED_PER_KIND = 5;
const VALID_INTEREST_ACTIONS = new Set<InterestAction>([
  "set_learned",
  "set_adjacent",
  "pin",
  "mute",
  "unmute",
  "remove",
]);

function parseOptionalStringArray(
  record: Record<string, unknown>,
  key: string,
  errorMessage: string,
): string[] | undefined {
  if (!(key in record) || record[key] === undefined) {
    return undefined;
  }
  const value = record[key];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new HttpError(errorMessage, 400);
  }
  return value;
}

function parseOptionalBoolean(
  record: Record<string, unknown>,
  key: string,
  errorMessage: string,
): boolean | undefined {
  if (!(key in record) || record[key] === undefined) {
    return undefined;
  }
  if (typeof record[key] !== "boolean") {
    throw new HttpError(errorMessage, 400);
  }
  return record[key];
}

export function parsePreferencePatch(body: unknown): PreferencePatchInput {
  if (!body || typeof body !== "object") {
    throw new HttpError("Invalid preferences update.", 400);
  }
  const record = body as Record<string, unknown>;
  const topics = parseOptionalStringArray(record, "topics", "Invalid topics.");
  const replaceTopics = parseOptionalStringArray(
    record,
    "replaceTopics",
    "Invalid topics.",
  );
  if (topics !== undefined && replaceTopics !== undefined) {
    throw new HttpError("Pass either topics or replaceTopics, not both.", 400);
  }
  const resolvedTopics = topics ?? replaceTopics;
  const addTopics = parseOptionalStringArray(
    record,
    "addTopics",
    "Invalid addTopics.",
  );
  const removeTopics = parseOptionalStringArray(
    record,
    "removeTopics",
    "Invalid removeTopics.",
  );
  if (
    resolvedTopics !== undefined &&
    (addTopics !== undefined || removeTopics !== undefined)
  ) {
    throw new HttpError(
      "Pass either topics (full replacement) or addTopics/removeTopics, not both.",
      400,
    );
  }

  const urls = parseOptionalStringArray(record, "urls", "Invalid links.");
  const replaceSources = parseOptionalStringArray(
    record,
    "replaceSources",
    "Invalid links.",
  );
  if (urls !== undefined && replaceSources !== undefined) {
    throw new HttpError("Pass either urls or replaceSources, not both.", 400);
  }
  const resolvedUrls = urls ?? replaceSources;

  const addUrls = parseOptionalStringArray(record, "addUrls", "Invalid addUrls.");
  const addSources = parseOptionalStringArray(
    record,
    "addSources",
    "Invalid addSources.",
  );
  if (addUrls !== undefined && addSources !== undefined) {
    throw new HttpError("Pass either addUrls or addSources, not both.", 400);
  }
  const resolvedAddUrls = addUrls ?? addSources;

  const removeUrls = parseOptionalStringArray(
    record,
    "removeUrls",
    "Invalid removeUrls.",
  );
  const removeSources = parseOptionalStringArray(
    record,
    "removeSources",
    "Invalid removeSources.",
  );
  if (removeUrls !== undefined && removeSources !== undefined) {
    throw new HttpError(
      "Pass either removeUrls or removeSources, not both.",
      400,
    );
  }
  const resolvedRemoveUrls = removeUrls ?? removeSources;

  if (
    resolvedUrls !== undefined &&
    (resolvedAddUrls !== undefined || resolvedRemoveUrls !== undefined)
  ) {
    throw new HttpError(
      "Pass either urls (full replacement) or addUrls/removeUrls, not both.",
      400,
    );
  }

  const enabled = parseOptionalBoolean(
    record,
    "enabled",
    "Invalid enabled flag.",
  );
  const briefsEnabled = parseOptionalBoolean(
    record,
    "briefsEnabled",
    "Invalid briefs flag.",
  );
  const autoLearnEnabled = parseOptionalBoolean(
    record,
    "autoLearnEnabled",
    "Invalid auto-learn flag.",
  );

  const patch: PreferencePatchInput = {
    ...(resolvedTopics !== undefined ? { topics: resolvedTopics } : {}),
    ...(addTopics !== undefined ? { addTopics } : {}),
    ...(removeTopics !== undefined ? { removeTopics } : {}),
    ...(resolvedUrls !== undefined ? { urls: resolvedUrls } : {}),
    ...(resolvedAddUrls !== undefined ? { addUrls: resolvedAddUrls } : {}),
    ...(resolvedRemoveUrls !== undefined
      ? { removeUrls: resolvedRemoveUrls }
      : {}),
    ...(enabled !== undefined ? { enabled } : {}),
    ...(briefsEnabled !== undefined ? { briefsEnabled } : {}),
    ...(autoLearnEnabled !== undefined ? { autoLearnEnabled } : {}),
  };

  if (Object.keys(patch).length === 0) {
    throw new HttpError("Provide at least one preference field to update.", 400);
  }

  return patch;
}

export function buildReadingPreferencesProfile(
  preferences: Preferences,
  learned: LearnedInterestsSnapshot,
): ReadingPreferencesProfile {
  return {
    ...preferences,
    learned: {
      topics: learned.topics,
      sources: learned.sources,
    },
    adjacent: {
      topics: learned.suggestedTopics,
      sources: learned.suggestedSources,
    },
    muted: learned.muted,
    limits: {
      maxTopics: MAX_TOPICS,
      maxTopicLength: MAX_TOPIC_LENGTH,
      maxSources: MAX_SOURCES,
      maxActiveLearnedTopics: MAX_ACTIVE_LEARNED_TOPICS,
      maxActiveLearnedSources: MAX_ACTIVE_LEARNED_SOURCES,
      maxSuggestedPerKind: MAX_SUGGESTED_PER_KIND,
    },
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

export async function readPreferencesProfile(
  convex: ConvexHttpClient,
): Promise<ReadingPreferencesProfile> {
  const [preferences, learned] = await Promise.all([
    readPreferences(convex),
    readLearnedInterests(convex),
  ]);
  return buildReadingPreferencesProfile(preferences, learned);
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

export async function patchPreferences(
  convex: ConvexHttpClient,
  input: PreferencePatchInput,
): Promise<Preferences> {
  const saved = await convex.mutation(api.settings.patch, input);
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
    const score =
      typeof record.score === "number" && Number.isFinite(record.score)
        ? record.score
        : undefined;
    return {
      url: record.url,
      title: record.title,
      ...(excerpt ? { excerpt } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
      ...(score !== undefined ? { score } : {}),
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
  if (pending.length === 0) {
    return { added: 0 };
  }
  const added = await materializeFinds(
    pending.map((url) => ({ url })),
    (article) => convex.mutation(api.finds.storeExtracted, article),
  );
  return { added };
}

export async function setFindVote(
  convex: ConvexHttpClient,
  findId: string,
  vote: FindVote | null,
) {
  return await convex.mutation(api.finds.setVote, { id: findId as Id<"finds">, vote });
}

export async function dismissFind(
  convex: ConvexHttpClient,
  findId: string,
): Promise<void> {
  if (!findId.trim()) {
    throw new HttpError("Invalid find.", 400);
  }
  await convex.mutation(api.finds.dismiss, {
    id: findId as Id<"finds">,
  });
}

export async function saveFind(
  convex: ConvexHttpClient,
  findId: string,
  fallbackUrl?: string,
): Promise<{ id: string | null }> {
  if (!findId.trim()) {
    throw new HttpError("Invalid find.", 400);
  }
  const result = await convex.mutation(api.finds.save, {
    id: findId as Id<"finds">,
  });
  if (result.articleId) {
    kickLibraryIndexing(convex, 2);
    return { id: result.articleId };
  }
  if (result.needsFetch && fallbackUrl?.trim()) {
    const saved = await saveSubmittedArticle(convex, { url: fallbackUrl });
    await convex.mutation(api.finds.save, {
      id: findId as Id<"finds">,
      articleId: saved.id as Id<"articles">,
    });
    return { id: saved.id };
  }
  return { id: null };
}

export async function readArticles(
  convex: ConvexHttpClient,
): Promise<ArticleSummary[]> {
  return await convex.query(api.articles.list, {});
}

export async function readBookmarks(
  convex: ConvexHttpClient,
): Promise<ArticleSummary[]> {
  return await convex.query(api.articles.listBookmarks, {});
}

export async function readHighlights(
  convex: ConvexHttpClient,
  limit?: number,
): Promise<SavedHighlight[]> {
  return await convex.query(api.highlights.list, limit ? { limit } : {});
}

export async function readArticleHighlights(
  convex: ConvexHttpClient,
  articleId: string,
): Promise<ArticleHighlight[]> {
  return await convex.query(api.highlights.listByArticle, {
    articleId: articleId as Id<"articles">,
  });
}

export async function readRelatedArticles(
  convex: ConvexHttpClient,
  articleId: string,
): Promise<RelatedDocument[]> {
  return await convex.query(api.searchIndex.getRelatedArticles, {
    articleId: articleId as Id<"articles">,
  });
}

export async function readMagazineIssueHighlights(
  convex: ConvexHttpClient,
  issueId: Id<"magazineIssues">,
): Promise<MagazinePieceHighlights[]> {
  return await convex.query(api.highlights.listByMagazineIssue, {
    issueId,
  });
}

export type CreateHighlightInput = {
  articleId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
  color?: HighlightColor;
};

export type CreateMagazineHighlightInput = {
  pieceId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
  color?: HighlightColor;
};

export async function createHighlight(
  convex: ConvexHttpClient,
  input: CreateHighlightInput,
): Promise<ArticleHighlight> {
  if (!input.articleId.trim()) {
    throw new HttpError("Invalid article.", 400);
  }
  const created = await convex.mutation(api.highlights.create, {
    articleId: input.articleId as Id<"articles">,
    quote: input.quote,
    ...(input.prefix ? { prefix: input.prefix } : {}),
    ...(input.suffix ? { suffix: input.suffix } : {}),
    startOffset: input.startOffset,
    endOffset: input.endOffset,
    ...(input.color ? { color: input.color } : {}),
  });
  kickLibraryIndexing(convex, 2);
  return created;
}

export async function createMagazineHighlight(
  convex: ConvexHttpClient,
  input: CreateMagazineHighlightInput,
): Promise<ArticleHighlight> {
  if (!input.pieceId.trim()) {
    throw new HttpError("Invalid magazine piece.", 400);
  }
  const created = await convex.mutation(api.highlights.createForMagazinePiece, {
    pieceId: input.pieceId as Id<"magazinePieces">,
    quote: input.quote,
    ...(input.prefix ? { prefix: input.prefix } : {}),
    ...(input.suffix ? { suffix: input.suffix } : {}),
    startOffset: input.startOffset,
    endOffset: input.endOffset,
    ...(input.color ? { color: input.color } : {}),
  });
  kickLibraryIndexing(convex, 2);
  return created;
}

export async function updateHighlight(
  convex: ConvexHttpClient,
  id: string,
  input: { color: HighlightColor },
): Promise<ArticleHighlight> {
  if (!id.trim()) {
    throw new HttpError("Invalid highlight.", 400);
  }
  return await convex.mutation(api.highlights.update, {
    id: id as Id<"highlights">,
    color: input.color,
  });
}

export async function deleteHighlight(
  convex: ConvexHttpClient,
  id: string,
): Promise<void> {
  if (!id.trim()) {
    throw new HttpError("Invalid highlight.", 400);
  }
  await convex.mutation(api.highlights.remove, {
    id: id as Id<"highlights">,
  });
}

export async function readLatestBrief(
  convex: ConvexHttpClient,
): Promise<ArticleSummary | null> {
  return await convex.query(api.articles.latestBrief, {});
}

export async function readRecentBriefs(
  convex: ConvexHttpClient,
  limit = 3,
): Promise<BriefSummary[]> {
  return await convex.query(api.articles.recentBriefs, { limit });
}

export async function readBriefs(
  convex: ConvexHttpClient,
): Promise<BriefSummary[]> {
  return await convex.query(api.articles.listBriefs, {});
}

export type MagazineIssueResult = FunctionReturnType<
  typeof api.magazine.getIssue
>;
export type MagazineIssueList = FunctionReturnType<
  typeof api.magazine.listIssues
>;

export async function readMagazineIssue(
  convex: ConvexHttpClient,
  issueNumber?: number,
): Promise<MagazineIssueResult> {
  return await convex.query(
    api.magazine.getIssue,
    typeof issueNumber === "number" ? { issueNumber } : {},
  );
}

export async function readMagazineIssues(
  convex: ConvexHttpClient,
): Promise<MagazineIssueList> {
  return await convex.query(api.magazine.listIssues, {});
}

export async function readDevMagazineCronControl(
  convex: ConvexHttpClient,
): Promise<DevMagazineCronControl | null> {
  if (process.env.NODE_ENV !== "development") {
    return null;
  }
  return await convex.query(api.magazine.getDevCronControl, {});
}

export async function setDevMagazineCronEnabled(
  convex: ConvexHttpClient,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  if (process.env.NODE_ENV !== "development") {
    throw new HttpError(
      "Developer controls are only available in development.",
      403,
    );
  }
  return await convex.mutation(api.magazine.setDevCronEnabled, { enabled });
}

export async function readDevBackgroundCronControl(
  convex: ConvexHttpClient,
): Promise<DevMagazineCronControl | null> {
  if (process.env.NODE_ENV !== "development") {
    return null;
  }
  return await convex.query(api.maintenance.getDevBackgroundCronControl, {});
}

export async function setDevBackgroundCronEnabled(
  convex: ConvexHttpClient,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  if (process.env.NODE_ENV !== "development") {
    throw new HttpError(
      "Developer controls are only available in development.",
      403,
    );
  }
  return await convex.mutation(api.maintenance.setDevBackgroundCronEnabled, {
    enabled,
  });
}

export async function readBriefProvenance(
  convex: ConvexHttpClient,
  articleId: string,
): Promise<BriefProvenance | null> {
  return await convex.query(api.research.briefProvenance, {
    articleId: articleId as Id<"articles">,
  });
}

export async function setBriefFeedback(
  convex: ConvexHttpClient,
  articleId: string,
  feedback: "helpful" | "dismissed" | null,
): Promise<void> {
  if (!articleId.trim()) {
    throw new HttpError("Invalid brief.", 400);
  }
  await convex.mutation(api.research.setBriefFeedback, {
    articleId: articleId as Id<"articles">,
    feedback,
  });
}

export async function readLearnedInterests(
  convex: ConvexHttpClient,
): Promise<LearnedInterestsSnapshot> {
  return await convex.query(api.learning.list, {});
}

export async function readXConnectionStatus(
  convex: ConvexHttpClient,
): Promise<XConnectionStatus | null> {
  return await convex.query(api.xBookmarks.status, {});
}

export async function setXSyncEnabled(
  convex: ConvexHttpClient,
  enabled: boolean,
): Promise<void> {
  await convex.mutation(api.xBookmarks.setSyncEnabled, { enabled });
}

export async function syncXBookmarks(
  convex: ConvexHttpClient,
): Promise<{ added: number; scanned: number; alreadySyncing: boolean }> {
  return await convex.action(api.xBookmarksAction.syncNow, {});
}

export async function disconnectXAccount(
  convex: ConvexHttpClient,
): Promise<void> {
  await convex.action(api.xBookmarksAction.disconnect, {});
}

export async function pinLearnedInterest(
  convex: ConvexHttpClient,
  id: string,
): Promise<void> {
  if (!id.trim()) {
    throw new HttpError("Invalid learned interest.", 400);
  }
  await convex.mutation(api.learning.pin, {
    id: id as Id<"learnedInterests">,
  });
}

export async function muteLearnedInterest(
  convex: ConvexHttpClient,
  id: string,
): Promise<void> {
  if (!id.trim()) {
    throw new HttpError("Invalid learned interest.", 400);
  }
  await convex.mutation(api.learning.mute, {
    id: id as Id<"learnedInterests">,
  });
}

export async function unmuteLearnedInterest(
  convex: ConvexHttpClient,
  id: string,
): Promise<void> {
  if (!id.trim()) {
    throw new HttpError("Invalid learned interest.", 400);
  }
  await convex.mutation(api.learning.unmute, {
    id: id as Id<"learnedInterests">,
  });
}

export function parseInterestOperations(body: unknown): InterestOperation[] {
  if (!body || typeof body !== "object") {
    throw new HttpError("Send an operations payload.", 400);
  }
  const record = body as Record<string, unknown>;
  const rawOps = Array.isArray(record.operations)
    ? record.operations
    : typeof record.action === "string"
      ? [record]
      : null;
  if (!rawOps || rawOps.length === 0) {
    throw new HttpError("Provide at least one interest operation.", 400);
  }
  if (rawOps.length > 25) {
    throw new HttpError("Apply at most 25 operations at a time.", 400);
  }

  return rawOps.map((entry) => {
    if (!entry || typeof entry !== "object") {
      throw new HttpError("Each operation must be an object.", 400);
    }
    const item = entry as Record<string, unknown>;
    if (
      typeof item.action !== "string" ||
      !VALID_INTEREST_ACTIONS.has(item.action as InterestAction)
    ) {
      throw new HttpError(`Invalid interest action: ${String(item.action)}`, 400);
    }
    const action = item.action as InterestAction;

    if (item.id !== undefined && (typeof item.id !== "string" || !item.id.trim())) {
      throw new HttpError("Invalid interest id.", 400);
    }
    if (
      item.kind !== undefined &&
      item.kind !== "topic" &&
      item.kind !== "source"
    ) {
      throw new HttpError(`Invalid interest kind: ${String(item.kind)}`, 400);
    }
    if (item.value !== undefined && typeof item.value !== "string") {
      throw new HttpError("Invalid interest value.", 400);
    }
    if (item.feedUrl !== undefined && typeof item.feedUrl !== "string") {
      throw new HttpError("Invalid feedUrl.", 400);
    }
    if (item.rationale !== undefined && typeof item.rationale !== "string") {
      throw new HttpError("Invalid rationale.", 400);
    }
    if (
      item.origin !== undefined &&
      item.origin !== "reading" &&
      item.origin !== "adjacent"
    ) {
      throw new HttpError(`Invalid interest origin: ${String(item.origin)}`, 400);
    }

    const id = typeof item.id === "string" ? item.id.trim() : undefined;
    const kind = item.kind as "topic" | "source" | undefined;
    const value = typeof item.value === "string" ? item.value : undefined;
    const feedUrl = typeof item.feedUrl === "string" ? item.feedUrl : undefined;
    const rationale =
      typeof item.rationale === "string" ? item.rationale : undefined;
    const origin = item.origin as "reading" | "adjacent" | undefined;

    if (!id && (!kind || !value?.trim())) {
      throw new HttpError(
        "Each operation must provide either `id` or both `kind` and `value`.",
        400,
      );
    }

    return {
      action,
      ...(id ? { id } : {}),
      ...(kind ? { kind } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(feedUrl !== undefined ? { feedUrl } : {}),
      ...(rationale !== undefined ? { rationale } : {}),
      ...(origin ? { origin } : {}),
    };
  });
}

export async function applyInterestOperations(
  convex: ConvexHttpClient,
  operations: InterestOperation[],
): Promise<InterestOperationsResponse> {
  const result = (await convex.mutation(api.learning.applyOperations, {
    operations,
  })) as {
    applied: AppliedInterestOutcome[];
    learned: LearnedInterestsSnapshot;
  };
  const preferences = await readPreferences(convex);
  return {
    applied: result.applied,
    preferences: buildReadingPreferencesProfile(preferences, result.learned),
  };
}

export async function readArticle(
  convex: ConvexHttpClient,
  id: string,
): Promise<ArticleDetail | null> {
  return await convex.query(api.articles.get, {
    id: id as Id<"articles">,
  });
}

export async function setArticleSaved(
  convex: ConvexHttpClient,
  articleId: string,
  saved: boolean,
): Promise<{
  saved: boolean;
  origin?: "saved" | "found" | "brief" | "bookmark";
}> {
  if (!articleId.trim()) {
    throw new HttpError("Invalid article.", 400);
  }
  const result = await convex.mutation(api.articles.setSaved, {
    id: articleId as Id<"articles">,
    saved,
  });
  kickLibraryIndexing(convex, 2);
  return result;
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

async function extractWithExaFallback(url: string) {
  try {
    return await extractArticle(url);
  } catch (error) {
    if (error instanceof ArticleSizeError) {
      throw error;
    }
    const exaApiKey = process.env.EXA_API_KEY;
    if (exaApiKey) {
      const recovered = await extractArticleViaExa(url, exaApiKey);
      if (recovered) {
        return recovered;
      }
    }
    throw error;
  }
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
    direct ??
    (typeof record.url === "string"
      ? await extractWithExaFallback(record.url)
      : null);
  if (!article) {
    throw new HttpError("Send a URL or an article to save.", 400);
  }
  const id = await convex.mutation(api.articles.save, article);
  kickLibraryIndexing(convex, 2);
  return { id, url: article.url, title: article.title };
}

export function kickLibraryIndexing(
  convex: ConvexHttpClient,
  limit = 4,
): void {
  if (typeof convex.action !== "function") {
    return;
  }
  void convex.action(api.searchAction.kickIndexing, { limit }).catch(() => {});
}

export type LibrarySearchInput = {
  query?: string;
  searches?: TypedSubQuery[];
  collections?: SearchCollection[];
  mode?: "fast" | "hybrid";
  limit?: number;
  minScore?: number;
  collapseBySource?: boolean;
  explain?: boolean;
};

export async function searchLibrary(
  convex: ConvexHttpClient,
  input: LibrarySearchInput,
): Promise<LibrarySearchResponse> {
  return await convex.action(api.searchAction.search, {
    ...(input.query !== undefined ? { query: input.query } : {}),
    ...(input.searches !== undefined ? { searches: input.searches } : {}),
    ...(input.collections !== undefined
      ? { collections: input.collections }
      : {}),
    ...(input.mode !== undefined ? { mode: input.mode } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
    ...(input.collapseBySource !== undefined
      ? { collapseBySource: input.collapseBySource }
      : {}),
    ...(input.explain !== undefined ? { explain: input.explain } : {}),
  });
}

export async function readLibraryStatus(
  convex: ConvexHttpClient,
): Promise<LibraryStatus> {
  return await convex.query(api.searchIndex.libraryStatus, {});
}

export async function triggerLibraryBackfill(
  convex: ConvexHttpClient,
  force = false,
): Promise<number> {
  return await convex.mutation(api.searchIndex.enqueueBackfill, {
    ...(force ? { force: true } : {}),
  });
}

export async function readArticleSlice(
  convex: ConvexHttpClient,
  input: {
    articleId?: string;
    magazinePieceId?: string;
    fromLine?: number;
    maxLines?: number;
    includeHighlights?: boolean;
  },
): Promise<ArticleSlice | null> {
  if (!input.articleId && !input.magazinePieceId) {
    return null;
  }
  return await convex.query(api.searchIndex.getArticleSlice, {
    ...(input.articleId
      ? { articleId: input.articleId as Id<"articles"> }
      : {}),
    ...(input.magazinePieceId
      ? { magazinePieceId: input.magazinePieceId as Id<"magazinePieces"> }
      : {}),
    ...(input.fromLine !== undefined ? { fromLine: input.fromLine } : {}),
    ...(input.maxLines !== undefined ? { maxLines: input.maxLines } : {}),
    ...(input.includeHighlights !== undefined
      ? { includeHighlights: input.includeHighlights }
      : {}),
  });
}

function parseEngagement(body: unknown): {
  articleId: Id<"articles">;
  opened: boolean;
  dwellMs?: number;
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
  if (
    typeof record.maxProgress !== "number" ||
    (record.dwellMs !== undefined && typeof record.dwellMs !== "number")
  ) {
    throw new HttpError("Invalid engagement.", 400);
  }
  return {
    articleId: record.articleId as Id<"articles">,
    opened: record.opened,
    ...(record.dwellMs !== undefined ? { dwellMs: record.dwellMs } : {}),
    maxProgress: record.maxProgress,
  };
}

export async function recordEngagement(
  convex: ConvexHttpClient,
  body: unknown,
): Promise<void> {
  await convex.mutation(api.engagement.record, parseEngagement(body));
}

function excludePendingUrls(
  knownUrls: string[],
  pendingUrls: string[],
): string[] {
  if (pendingUrls.length === 0) {
    return knownUrls;
  }
  const pendingSet = new Set<string>();
  for (const url of pendingUrls) {
    pendingSet.add(url);
    const normalized = normalizeSourceUrl(url);
    if (normalized.ok) {
      pendingSet.add(normalized.source.url);
    }
  }
  return knownUrls.filter((url) => {
    if (pendingSet.has(url)) {
      return false;
    }
    const normalized = normalizeSourceUrl(url);
    return !(normalized.ok && pendingSet.has(normalized.source.url));
  });
}

function toSourceStatusUpdates(updates: SourceFetchUpdate[]) {
  return updates.map((update) => ({
    url: update.url,
    kind: update.kind,
    feedUrl: update.feedUrl ?? null,
    lastFetchedAt: update.lastFetchedAt,
    lastError: update.lastError ?? null,
    itemCount: update.itemCount,
  }));
}

async function searchAndStore(convex: ConvexHttpClient): Promise<number> {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) {
    throw new Error("EXA_API_KEY is missing.");
  }
  const openaiApiKey = process.env.OPENAI_API_KEY;
  const discovery = await convex.query(api.settings.discoveryConfig, {});
  if (discovery.topics.length === 0 || discovery.sources.length === 0) {
    throw new Error("Add topics and links, then save them.");
  }
  const now = Date.now();
  const [knownUrls, hostAffinity, pending, tasteProfile] = await Promise.all([
    convex.query(api.finds.knownUrls, {}),
    convex.query(api.finds.hostAffinity, {}),
    convex.query(api.finds.pending, {}),
    convex.query(api.finds.tasteProfile, { now }).catch(() => undefined),
  ]);
  const filteredKnownUrls = excludePendingUrls(knownUrls, pending);
  const result = await searchFindsDetailed({
    apiKey,
    ...(openaiApiKey ? { openaiApiKey } : {}),
    topics: discovery.topics,
    ...(discovery.adjacentTopics && discovery.adjacentTopics.length > 0
      ? { adjacentTopics: discovery.adjacentTopics }
      : {}),
    ...(discovery.mutedTopics.length > 0
      ? { mutedTopics: discovery.mutedTopics }
      : {}),
    sources: discovery.sources,
    hostAffinity,
    ...(tasteProfile ? { tasteProfile } : {}),
    knownUrls: filteredKnownUrls,
  });
  if (result.sourceUpdates.length > 0) {
    await convex.mutation(api.settings.recordSourceStatus, {
      updates: toSourceStatusUpdates(result.sourceUpdates),
    });
  }
  return await materializeFinds(
    [
      ...result.articles.map((article) => ({
        url: article.url,
        score: article.score,
        ...(article.discoveryKind ? { discoveryKind: article.discoveryKind } : {}),
        ...(article.discoveryNote ? { discoveryNote: article.discoveryNote } : {}),
      })),
      ...pending.map((url) => ({ url })),
    ],
    (article) => convex.mutation(api.finds.storeExtracted, article),
    { knownUrls: filteredKnownUrls },
  );
}

export async function collectSearch(
  convex: ConvexHttpClient,
  options: { force: boolean },
): Promise<{ added: number; scheduled: boolean; async: boolean }> {
  if (options.force && process.env.NODE_ENV !== "development") {
    throw new HttpError(
      "Finding articles by hand is only available in development.",
      403,
    );
  }
  if (!options.force) {
    const claim = await convex.mutation(api.settings.claimCollect, {});
    return { added: 0, scheduled: claim.scheduled, async: true };
  }

  const added = await searchAndStore(convex);
  return { added, scheduled: true, async: false };
}

import type {
  BriefAccent,
  BriefExplainerResolved,
} from "../../shared/brief-illustrations";
import type { SearchCollection } from "../../shared/content-chunker";
import type { FusionExplain, TypedSubQuery } from "../../shared/hybrid-search";
import type { SourceKind, SourceLink } from "../../shared/settings";
import type { BriefFormat, BriefSlot } from "../../shared/research-subject";

export type {
  BriefAccent,
  BriefExplainerResolved,
  BriefFormat,
  BriefSlot,
  FusionExplain,
  SearchCollection,
  SourceKind,
  SourceLink,
  TypedSubQuery,
};

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export type Preferences = {
  topics: string[];
  enabled: boolean;
  briefsEnabled: boolean;
  autoLearnEnabled: boolean;
  nextRunAt: number | null;
  sources: SourceLink[];
  persisted: boolean;
};

export type LearnedInterest = {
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

export type LearnedInterestsSnapshot = {
  topics: LearnedInterest[];
  sources: LearnedInterest[];
  suggestedTopics: LearnedInterest[];
  suggestedSources: LearnedInterest[];
  muted: LearnedInterest[];
};

export type PreferencePatchInput = {
  topics?: string[];
  addTopics?: string[];
  removeTopics?: string[];
  urls?: string[];
  addUrls?: string[];
  removeUrls?: string[];
  enabled?: boolean;
  briefsEnabled?: boolean;
  autoLearnEnabled?: boolean;
};

export type InterestAction =
  | "set_learned"
  | "set_adjacent"
  | "pin"
  | "mute"
  | "unmute"
  | "remove";

export type InterestOperation = {
  action: InterestAction;
  id?: string;
  kind?: "topic" | "source";
  value?: string;
  feedUrl?: string;
  rationale?: string;
  origin?: "reading" | "adjacent";
};

export type AppliedInterestOutcome = {
  action: InterestAction;
  kind: "topic" | "source";
  label: string;
  status: "active" | "suggested" | "muted" | "pinned" | "removed";
  id?: string;
};

export type ReadingPreferencesProfile = Preferences & {
  learned: {
    topics: LearnedInterest[];
    sources: LearnedInterest[];
  };
  adjacent: {
    topics: LearnedInterest[];
    sources: LearnedInterest[];
  };
  muted: LearnedInterest[];
  limits: {
    maxTopics: number;
    maxTopicLength: number;
    maxSources: number;
    maxActiveLearnedTopics: number;
    maxActiveLearnedSources: number;
    maxSuggestedPerKind: number;
  };
};

export type InterestOperationsResponse = {
  applied: AppliedInterestOutcome[];
  preferences: ReadingPreferencesProfile;
};

export type XConnectionStatus = {
  connected: true;
  xUserId: string;
  xUsername: string;
  xName?: string;
  syncEnabled: boolean;
  lastSyncedAt?: number;
  lastSyncAdded?: number;
  lastError?: string;
  syncingSince?: number;
};

export type ArticleSummary = {
  _id: string;
  _creationTime: number;
  url: string;
  title: string;
  author?: string;
  source?: string;
  publishedAt?: number;
  excerpt?: string;
  imageUrl?: string;
  wordCount: number;
};

export type BriefSummary = ArticleSummary & {
  domain?: string;
  slot?: BriefSlot;
  format?: BriefFormat;
  feedback?: "helpful" | "dismissed";
};

export type FindVote = "up" | "down";

export type ArticleDetail = ArticleSummary & {
  find?: { id: string; vote?: FindVote };
  userId?: string;
  bodyHtml: string;
  origin?: "saved" | "found" | "brief" | "bookmark";
  introArtAlt?: string;
  briefAccent?: BriefAccent;
  briefVisuals?: BriefExplainerResolved[];
};

export type FindSummary = {
  vote?: FindVote;
  _id: string;
  url: string;
  title: string;
  host: string;
  excerpt?: string;
  publishedAt?: number;
  imageUrl?: string;
  articleId?: string;
  score?: number;
  discoveryKind?: "core" | "adjacent";
  discoveryNote?: string;
  status: "new" | "saved" | "dismissed";
};

export type BriefFeedback = "helpful" | "dismissed";

export type BriefProvenance = {
  subject: string;
  domain?: string;
  slot?: BriefSlot;
  format?: BriefFormat;
  feedback?: BriefFeedback;
  supportArticles: Array<{
    _id: string;
    title: string;
    url: string;
    author?: string;
    source?: string;
    imageUrl?: string;
    publishedAt?: number;
    wordCount?: number;
  }>;
};

export type HighlightColor = "yellow" | "blue" | "green" | "pink";

export type ArticleHighlight = {
  _id: string;
  _creationTime: number;
  userId?: string;
  articleId?: string;
  magazinePieceId?: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
  color?: HighlightColor;
  updatedAt: number;
};

export type MagazinePieceHighlights = {
  pieceId: string;
  highlights: ArticleHighlight[];
};

export type DevCronControl = {
  available: boolean;
  enabled: boolean;
};

export type DevMagazineCronControl = DevCronControl;

export type SavedTabPayload =
  | { tab: "saved"; articles: ArticleSummary[] }
  | { tab: "highlights"; highlights: SavedHighlight[] }
  | { tab: "briefs"; briefs: BriefSummary[] }
  | { tab: "bookmarks"; bookmarks: ArticleSummary[]; xConnected: boolean };

export type SavedHighlight = ArticleHighlight & {
  articleTitle: string;
  articleUrl: string;
  articleSource?: string;
  articleAuthor?: string;
  articleImageUrl?: string;
  magazineIssueNumber?: number;
  magazinePieceSlug?: string;
};

export type LibrarySearchHit = {
  chunkId: string;
  sourceKey: string;
  collection: SearchCollection;
  articleId?: string;
  magazinePieceId?: string;
  magazineIssueNumber?: number;
  magazinePieceSlug?: string;
  highlightId?: string;
  title: string;
  heading?: string;
  author?: string;
  sourceLabel?: string;
  url?: string;
  href: string;
  snippet: string;
  anchorText: string;
  context: string;
  score: number;
  matchedChunkCount: number;
  publishedAt?: number;
  explain?: FusionExplain;
};

export type LibrarySearchResponse = {
  results: LibrarySearchHit[];
  usedVector: boolean;
  fallbackUsed: boolean;
};

export type LibraryStatus = {
  indexedDocuments: Record<SearchCollection, number>;
  pendingJobs: number;
  failedJobs: number;
  embeddingVersion: string;
  topics: string[];
  learnedTopics: string[];
  topSources: string[];
};

export type ArticleSlice = {
  id: string;
  articleId?: string;
  magazinePieceId?: string;
  magazineIssueNumber?: number;
  magazinePieceSlug?: string;
  title: string;
  url?: string;
  author?: string;
  source?: string;
  collection: SearchCollection;
  publishedAt?: number;
  wordCount: number;
  readProgress?: number;
  startLine: number;
  endLine: number;
  totalLines: number;
  truncated: boolean;
  content: string;
  highlights: Array<{
    id: string;
    quote: string;
    color?: string;
  }>;
};

export type RelatedDocument = {
  sourceKey: string;
  collection: SearchCollection;
  articleId?: string;
  magazinePieceId?: string;
  magazineIssueNumber?: number;
  magazinePieceSlug?: string;
  title: string;
  sourceLabel?: string;
  url?: string;
  author?: string;
  imageUrl?: string;
  publishedAt?: number;
  wordCount?: number;
  briefFormat?: BriefFormat;
  score: number;
};

export type SessionTokenGetter = (options?: {
  skipCache?: boolean;
}) => Promise<string | null>;

export async function readerApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    credentials: init?.credentials ?? "same-origin",
    headers: {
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
    throw new ApiError(message, response.status);
  }
  return data as T;
}

/**
 * Ensures Clerk's client session cookie is ready before calling a cookie-authenticated
 * API route, and refreshes the session token once via `skipCache: true` if a POST/API
 * request hits a transient 401 right after sign-in (Clerk middleware only handshakes
 * or refreshes expired cookies on GET navigations).
 */
export async function readerApiWithAuthRetry<T>(
  path: string,
  init: RequestInit | undefined,
  getToken: SessionTokenGetter,
): Promise<T> {
  const initialToken = await getToken().catch(() => null);
  if (!initialToken) {
    throw new ApiError("Not authenticated", 401);
  }
  try {
    return await readerApi<T>(path, init);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) {
      throw error;
    }
    const refreshedToken = await getToken({ skipCache: true }).catch(() => null);
    if (!refreshedToken) {
      throw error;
    }
    return await readerApi<T>(path, init);
  }
}

import type { SourceKind, SourceLink } from "../../shared/settings";
import type { BriefFormat, BriefSlot } from "../../shared/research-subject";

export type { BriefFormat, BriefSlot, SourceKind, SourceLink };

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

export type ArticleDetail = ArticleSummary & {
  userId?: string;
  bodyHtml: string;
  origin?: "saved" | "found" | "brief" | "bookmark";
};

export type FindSummary = {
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

export type BriefProvenance = {
  subject: string;
  domain?: string;
  slot?: BriefSlot;
  format?: BriefFormat;
  feedback?: "helpful" | "dismissed";
  supportArticles: Array<{
    _id: string;
    title: string;
    url: string;
    source?: string;
  }>;
};

export type HighlightColor = "yellow" | "blue" | "green" | "pink";

export type ArticleHighlight = {
  _id: string;
  _creationTime: number;
  userId?: string;
  articleId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset: number;
  endOffset: number;
  color?: HighlightColor;
  updatedAt: number;
};

export type SavedHighlight = ArticleHighlight & {
  articleTitle: string;
  articleUrl: string;
  articleSource?: string;
  articleAuthor?: string;
  articleImageUrl?: string;
};

export async function readerApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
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

import type { SourceKind, SourceLink } from "../../shared/settings";

export type { SourceKind, SourceLink };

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
  nextRunAt: number | null;
  sources: SourceLink[];
  persisted: boolean;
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

export type ArticleDetail = ArticleSummary & {
  userId?: string;
  bodyHtml: string;
  origin?: "saved" | "found" | "brief";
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
  status: "new" | "saved" | "dismissed";
};

export type BriefProvenance = {
  subject: string;
  supportArticles: Array<{
    _id: string;
    title: string;
    url: string;
    source?: string;
  }>;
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

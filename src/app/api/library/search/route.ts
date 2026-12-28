import {
  convexForRequest,
  errorResponse,
  HttpError,
  readJson,
} from "@/lib/convex-request";
import type { SearchCollection, TypedSubQuery } from "@/lib/reader-api";
import { searchLibrary } from "@/lib/reader-server";

export const maxDuration = 30;

const VALID_COLLECTIONS = new Set<SearchCollection>([
  "saved",
  "bookmark",
  "brief",
  "magazine",
  "highlight",
]);

const VALID_SUBQUERY_TYPES = new Set<TypedSubQuery["type"]>([
  "lex",
  "vec",
  "hyde",
]);

function parseCollections(raw: unknown): SearchCollection[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw new HttpError("collections must be an array.", 400);
  }
  const out: SearchCollection[] = [];
  for (const item of raw) {
    if (
      typeof item !== "string" ||
      !VALID_COLLECTIONS.has(item as SearchCollection)
    ) {
      throw new HttpError(`Invalid collection: ${String(item)}`, 400);
    }
    out.push(item as SearchCollection);
  }
  return out.length > 0 ? out : undefined;
}

function parseSearches(raw: unknown): TypedSubQuery[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw new HttpError("searches must be an array.", 400);
  }
  const out: TypedSubQuery[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      throw new HttpError("Each search entry must be an object.", 400);
    }
    const record = item as Record<string, unknown>;
    if (
      typeof record.type !== "string" ||
      !VALID_SUBQUERY_TYPES.has(record.type as TypedSubQuery["type"]) ||
      typeof record.query !== "string"
    ) {
      throw new HttpError("Invalid search sub-query.", 400);
    }
    const query = record.query.trim();
    if (query) {
      out.push({ type: record.type as TypedSubQuery["type"], query });
    }
  }
  return out.length > 0 ? out.slice(0, 8) : undefined;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const query = url.searchParams.get("q")?.trim() ?? "";
    if (!query) {
      return Response.json({
        results: [],
        usedVector: false,
        fallbackUsed: false,
      });
    }
    const modeParam = url.searchParams.get("mode");
    const mode = modeParam === "hybrid" ? "hybrid" : "fast";
    const rawLimit = Number(url.searchParams.get("limit") ?? "8");
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(Math.floor(rawLimit), 20))
      : 8;
    const rawCollections = url.searchParams.getAll("collection");
    const collections =
      rawCollections.length > 0 ? parseCollections(rawCollections) : undefined;

    const convex = await convexForRequest(request);
    const data = await searchLibrary(convex, {
      query,
      mode,
      limit,
      ...(collections ? { collections } : {}),
    });
    return Response.json(data);
  } catch (error) {
    return errorResponse(error, "Could not search library.");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    if (!body || typeof body !== "object") {
      throw new HttpError("Send a search payload.", 400);
    }
    const record = body as Record<string, unknown>;
    const query =
      typeof record.query === "string" ? record.query.trim() : undefined;
    const searches = parseSearches(record.searches);
    if (!query && (!searches || searches.length === 0)) {
      throw new HttpError("Provide a query or searches array.", 400);
    }

    const collections = parseCollections(record.collections);
    const mode =
      record.mode === "fast" || record.mode === "hybrid"
        ? record.mode
        : "hybrid";
    const limit =
      typeof record.limit === "number" && Number.isFinite(record.limit)
        ? Math.max(1, Math.min(Math.floor(record.limit), 24))
        : 8;
    const minScore =
      typeof record.minScore === "number" && Number.isFinite(record.minScore)
        ? Math.max(0, Math.min(record.minScore, 1))
        : undefined;
    const collapseBySource =
      typeof record.collapseBySource === "boolean"
        ? record.collapseBySource
        : undefined;
    const explain =
      typeof record.explain === "boolean" ? record.explain : undefined;

    const convex = await convexForRequest(request);
    const data = await searchLibrary(convex, {
      ...(query ? { query } : {}),
      ...(searches ? { searches } : {}),
      ...(collections ? { collections } : {}),
      mode,
      limit,
      ...(minScore !== undefined ? { minScore } : {}),
      ...(collapseBySource !== undefined ? { collapseBySource } : {}),
      ...(explain !== undefined ? { explain } : {}),
    });
    return Response.json(data);
  } catch (error) {
    return errorResponse(error, "Could not search library.");
  }
}

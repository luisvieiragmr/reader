import {
  convexForRequest,
  errorResponse,
  HttpError,
} from "@/lib/convex-request";
import type { SavedTabPayload } from "@/lib/reader-api";
import {
  readArticles,
  readBookmarks,
  readBriefs,
  readHighlights,
  readXConnectionStatus,
} from "@/lib/reader-server";

export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const tab = url.searchParams.get("tab") ?? "saved";
    if (
      tab !== "saved" &&
      tab !== "highlights" &&
      tab !== "briefs" &&
      tab !== "bookmarks"
    ) {
      throw new HttpError("Invalid tab.", 400);
    }

    const convex = await convexForRequest(request);
    let payload: SavedTabPayload;
    if (tab === "saved") {
      payload = { tab, articles: await readArticles(convex) };
    } else if (tab === "highlights") {
      payload = { tab, highlights: await readHighlights(convex) };
    } else if (tab === "briefs") {
      payload = { tab, briefs: await readBriefs(convex) };
    } else {
      const [bookmarks, xConnection] = await Promise.all([
        readBookmarks(convex),
        readXConnectionStatus(convex).catch(() => null),
      ]);
      payload = {
        tab,
        bookmarks,
        xConnected: xConnection !== null,
      };
    }
    return Response.json(payload);
  } catch (error) {
    return errorResponse(error, "Could not load saved items.");
  }
}

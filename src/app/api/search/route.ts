import { collectSearch } from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const force =
      body !== null &&
      typeof body === "object" &&
      "force" in body &&
      body.force === true;
    if (force && process.env.NODE_ENV !== "development") {
      return Response.json(
        { error: "Finding articles by hand is only available in development." },
        { status: 403 },
      );
    }

    const convex = await convexForRequest(request);
    return Response.json(await collectSearch(convex, { force }));
  } catch (error) {
    return errorResponse(error, "Could not collect articles.");
  }
}

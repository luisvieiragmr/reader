import {
  applyInterestOperations,
  parseInterestOperations,
  readLearnedInterests,
  readPreferencesProfile,
} from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

export async function GET(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const includePreferences = new URL(request.url).searchParams.get(
      "includePreferences",
    );
    if (includePreferences === "1" || includePreferences === "true") {
      return Response.json(await readPreferencesProfile(convex));
    }
    return Response.json(await readLearnedInterests(convex));
  } catch (error) {
    return errorResponse(error, "Could not load interests.");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const operations = parseInterestOperations(await readJson(request));
    return Response.json(await applyInterestOperations(convex, operations));
  } catch (error) {
    return errorResponse(error, "Could not update interests.");
  }
}

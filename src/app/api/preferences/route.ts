import {
  buildReadingPreferencesProfile,
  createPreferences,
  deletePreferences,
  parsePreferencePatch,
  parsePreferences,
  patchPreferences,
  readLearnedInterests,
  readPreferences,
  readPreferencesProfile,
  updatePreferences,
} from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

function wantsInterests(request: Request): boolean {
  const value = new URL(request.url).searchParams.get("includeInterests");
  return value === "1" || value === "true";
}

export async function GET(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    if (wantsInterests(request)) {
      return Response.json(await readPreferencesProfile(convex));
    }
    return Response.json(await readPreferences(convex));
  } catch (error) {
    return errorResponse(error, "Could not load preferences.");
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const saved = await createPreferences(
      convex,
      parsePreferences(await readJson(request)),
    );
    return Response.json(saved, { status: 201 });
  } catch (error) {
    return errorResponse(error, "Could not save preferences.");
  }
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const saved = await updatePreferences(
      convex,
      parsePreferences(await readJson(request)),
    );
    return Response.json(saved);
  } catch (error) {
    return errorResponse(error, "Could not save preferences.");
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    const saved = await patchPreferences(
      convex,
      parsePreferencePatch(await readJson(request)),
    );
    if (wantsInterests(request)) {
      const learned = await readLearnedInterests(convex);
      return Response.json(buildReadingPreferencesProfile(saved, learned));
    }
    return Response.json(saved);
  } catch (error) {
    return errorResponse(error, "Could not update preferences.");
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
    await deletePreferences(convex);
    return Response.json({
      topics: [],
      enabled: false,
      briefsEnabled: false,
      autoLearnEnabled: true,
      nextRunAt: null,
      sources: [],
      persisted: false,
    });
  } catch (error) {
    return errorResponse(error, "Could not delete preferences.");
  }
}

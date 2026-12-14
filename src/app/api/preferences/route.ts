import {
  createPreferences,
  deletePreferences,
  parsePreferences,
  readPreferences,
  updatePreferences,
} from "@/lib/reader-server";
import {
  convexForRequest,
  errorResponse,
  readJson,
} from "@/lib/convex-request";

export async function GET(request: Request): Promise<Response> {
  try {
    const convex = await convexForRequest(request);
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

import { readArticle, readArticleSlice } from "@/lib/reader-server";
import { convexForRequest, errorResponse } from "@/lib/convex-request";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await params;
    const convex = await convexForRequest(request);
    const url = new URL(request.url);
    const sliceMode =
      url.searchParams.get("slice") === "1" ||
      url.searchParams.has("fromLine") ||
      url.searchParams.has("maxLines");

    if (sliceMode) {
      const kind = url.searchParams.get("kind");
      const rawFrom = url.searchParams.get("fromLine");
      const rawMax = url.searchParams.get("maxLines");
      const fromLine =
        rawFrom !== null && Number.isFinite(Number(rawFrom))
          ? Number(rawFrom)
          : undefined;
      const maxLines =
        rawMax !== null && Number.isFinite(Number(rawMax))
          ? Number(rawMax)
          : undefined;
      const includeHighlights =
        url.searchParams.get("includeHighlights") !== "0";

      const slice = await readArticleSlice(convex, {
        ...(kind === "magazinePiece"
          ? { magazinePieceId: id }
          : { articleId: id }),
        ...(fromLine !== undefined ? { fromLine } : {}),
        ...(maxLines !== undefined ? { maxLines } : {}),
        includeHighlights,
      });
      if (!slice) {
        return Response.json({ error: "Article not found." }, { status: 404 });
      }
      return Response.json(slice);
    }

    const article = await readArticle(convex, id);
    if (!article) {
      return Response.json({ error: "Article not found." }, { status: 404 });
    }
    return Response.json(article);
  } catch (error) {
    return errorResponse(error, "Could not load that article.");
  }
}

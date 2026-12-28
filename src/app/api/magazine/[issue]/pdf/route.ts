import type { NextRequest } from "next/server";
import type { MagazinePrintRole } from "../../../../../../shared/magazine-graphics";
import {
  PRINT_LAYOUTS,
  type PrintBinding,
  type PrintLayout,
} from "../../../../../../shared/magazine-print";
import {
  exportMagazinePressPdf,
  PrintBrowserUnavailableError,
} from "@/lib/magazine-print-pdf";
import { openViewer, readMagazineIssue } from "@/lib/reader-server";

export const maxDuration = 60;

const VALID_PARTS = new Set(["proof", "interior", "cover"]);
const VALID_ROLES = new Set<MagazinePrintRole>([
  "feature",
  "dispatch",
  "marginalia",
  "digital_only",
]);

function parseRoleOverrides(
  raw: string | null,
): Record<string, MagazinePrintRole> | undefined {
  if (!raw) return undefined;
  const overrides: Record<string, MagazinePrintRole> = {};
  for (const entry of raw.split(",")) {
    const [key, role] = entry.split(":");
    if (key && role && VALID_ROLES.has(role as MagazinePrintRole)) {
      overrides[key.trim()] = role as MagazinePrintRole;
    }
  }
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/magazine/[issue]/pdf">,
) {
  const { issue: issueParam } = await context.params;
  const issueNumber = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(issueNumber) || issueNumber < 1) {
    return Response.json({ error: "Invalid issue number." }, { status: 400 });
  }

  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return Response.json({ error: "Not authenticated." }, { status: 401 });
  }

  const data = await readMagazineIssue(viewer.convex, issueNumber);
  if (!data) {
    return Response.json({ error: "Issue not found." }, { status: 404 });
  }

  const sp = request.nextUrl.searchParams;
  const partRaw = sp.get("part") ?? "proof";
  const part = (VALID_PARTS.has(partRaw) ? partRaw : "proof") as
    "proof" | "interior" | "cover";
  const binding: PrintBinding =
    sp.get("binding") === "perfect_bound" ? "perfect_bound" : "saddle_stitch";
  const bleed = sp.get("bleed") !== "0";
  const cropMarks = sp.get("marks") === "1";
  const interiorPagesParam = sp.get("interiorPages");
  const explicitInteriorPages = interiorPagesParam
    ? Number.parseInt(interiorPagesParam, 10)
    : undefined;
  const roleOverrides = parseRoleOverrides(sp.get("roles"));

  const layouts: Record<string, PrintLayout> = {};
  const leadId = sp.get("lead") ?? undefined;
  for (const piece of data.pieces) {
    const layout = PRINT_LAYOUTS.find(
      (value) => value === sp.get(`layout.${piece._id}`),
    );
    if (layout) layouts[piece._id] = layout;
  }

  const origin = request.nextUrl.origin;
  const digitalIssueUrl = `${origin}/magazine/${data.issue.issueNumber}`;

  try {
    const result = await exportMagazinePressPdf({
      issue: data.issue,
      pieces: data.pieces,
      part,
      binding,
      bleed,
      cropMarks,
      digitalIssueUrl,
      roleOverrides,
      leadId,
      layouts,
      ...(explicitInteriorPages && Number.isFinite(explicitInteriorPages)
        ? { explicitInteriorPages }
        : {}),
    });

    return new Response(Buffer.from(result.pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
        "X-Queue-Page-Count": String(result.pageCount),
        "X-Queue-Spine-Mm": String(result.imposition.spineWidthMm),
      },
    });
  } catch (error) {
    if (error instanceof PrintBrowserUnavailableError) {
      return Response.json(
        { error: error.message, fallback: "browser_print" },
        { status: 501 },
      );
    }
    const message =
      error instanceof Error ? error.message : "Could not export print PDF.";
    console.error("Press PDF export failed:", message);
    return Response.json({ error: message }, { status: 500 });
  }
}

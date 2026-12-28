import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { MagazineReader } from "@/components/magazine-reader";
import { MagazineSkeleton } from "@/components/page-skeletons";
import { readerErrorMessage } from "@/lib/convex-request";
import type { MagazinePieceHighlights } from "@/lib/reader-api";
import {
  openViewer,
  readMagazineIssue,
  readMagazineIssueHighlights,
  readMagazineIssues,
  type MagazineIssueList,
  type MagazineIssueResult,
} from "@/lib/reader-server";

export const maxDuration = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ issue: string }>;
}): Promise<Metadata> {
  const { issue: issueParam } = await params;
  const num = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(num) || num < 1) {
    return { title: "Issue — Queue" };
  }
  return {
    title: `Issue ${String(num).padStart(2, "0")} — Queue`,
  };
}

async function MagazineIssueContent({
  params,
  searchParams,
}: Pick<PageProps<"/magazine/[issue]">, "params" | "searchParams">) {
  const [{ issue: issueParam }, resolvedSearch] = await Promise.all([
    params,
    searchParams,
  ]);
  const initialHighlightId =
    typeof resolvedSearch.highlight === "string"
      ? resolvedSearch.highlight
      : undefined;
  const num = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(num) || num < 1) {
    notFound();
  }

  const viewer = await openViewer();
  if (viewer.status === "signed-out") {
    return (
      <AppChromeHidden>
        <LoginSurface />
      </AppChromeHidden>
    );
  }
  if (viewer.status === "missing-convex-token") {
    return <ConvexAuthMismatch />;
  }

  let initialData: MagazineIssueResult | undefined;
  let initialIssues: MagazineIssueList | undefined;
  let initialHighlightsByPiece: MagazinePieceHighlights[] | undefined;
  let loadError: string | null = null;
  try {
    [initialData, initialIssues] = await Promise.all([
      readMagazineIssue(viewer.convex, num),
      readMagazineIssues(viewer.convex),
    ]);
    if (initialData?.issue) {
      initialHighlightsByPiece = await readMagazineIssueHighlights(
        viewer.convex,
        initialData.issue._id,
      ).catch(() => []);
    }
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load that issue.");
  }

  return (
    <MagazineReader
      key={num}
      issueNumber={num}
      initialData={initialData}
      initialIssues={initialIssues}
      initialHighlightsByPiece={initialHighlightsByPiece}
      initialHighlightId={initialHighlightId}
      loadError={loadError}
    />
  );
}

export default function MagazineIssuePage(
  props: PageProps<"/magazine/[issue]">,
) {
  return (
    <Suspense fallback={<MagazineSkeleton />}>
      <MagazineIssueContent
        params={props.params}
        searchParams={props.searchParams}
      />
    </Suspense>
  );
}

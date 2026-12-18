import { Suspense } from "react";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { ReaderSkeleton } from "@/components/page-skeletons";
import { ReaderView } from "@/components/reader-view";
import { readerErrorMessage } from "@/lib/convex-request";
import type { ArticleDetail, BriefProvenance } from "@/lib/reader-api";
import {
  openViewer,
  readArticle,
  readBriefProvenance,
} from "@/lib/reader-server";

export const maxDuration = 60;

async function ReadContent({
  params,
}: Pick<PageProps<"/read/[id]">, "params">) {
  const { id } = await params;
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

  let article: ArticleDetail | null = null;
  let provenance: BriefProvenance | null = null;
  let loadError: string | null = null;
  try {
    article = await readArticle(viewer.convex, id);
    provenance =
      article?.origin === "brief"
        ? await readBriefProvenance(viewer.convex, article._id).catch(
            () => null,
          )
        : null;
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load that article.");
  }

  return (
    <ReaderView
      article={article}
      provenance={provenance}
      loadError={loadError}
    />
  );
}

export default function ReadPage(props: PageProps<"/read/[id]">) {
  return (
    <Suspense fallback={<ReaderSkeleton />}>
      <ReadContent params={props.params} />
    </Suspense>
  );
}

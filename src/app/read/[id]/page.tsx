import { LoginSurface } from "@/components/login-surface";
import { ReaderView } from "@/components/reader-view";
import { readerErrorMessage } from "@/lib/convex-request";
import type { ArticleDetail, BriefProvenance } from "@/lib/reader-api";
import {
  openViewer,
  readArticle,
  readBriefProvenance,
} from "@/lib/reader-server";

export const maxDuration = 60;

export default async function ReadPage(props: PageProps<"/read/[id]">) {
  const { id } = await props.params;
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return <LoginSurface />;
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

import { LoginSurface } from "@/components/login-surface";
import { ReaderView } from "@/components/reader-view";
import { readerErrorMessage } from "@/lib/convex-request";
import { openViewer, readArticle } from "@/lib/reader-server";

export const maxDuration = 60;

export default async function ReadPage(props: PageProps<"/read/[id]">) {
  const { id } = await props.params;
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return <LoginSurface />;
  }

  try {
    const article = await readArticle(viewer.convex, id);
    return <ReaderView article={article} />;
  } catch (error) {
    return (
      <ReaderView
        article={null}
        loadError={readerErrorMessage(error, "Could not load that article.")}
      />
    );
  }
}

import { Suspense } from "react";
import { LoginSurface } from "@/components/login-surface";
import { QueueView } from "@/components/queue-view";
import { Skeleton } from "@/components/ui/skeleton";
import { readerErrorMessage } from "@/lib/convex-request";
import { openViewer, readArticles } from "@/lib/reader-server";

export const maxDuration = 60;

function SavedFallback() {
  return (
    <main className="flex min-h-dvh flex-col bg-body px-5 pt-16 text-primary">
      <Skeleton className="mx-auto mb-6 h-10 w-40 rounded-lg bg-muted" />
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
      </div>
    </main>
  );
}

async function SavedContent() {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return <LoginSurface />;
  }

  try {
    const articles = await readArticles(viewer.convex);
    return (
      <Suspense fallback={<SavedFallback />}>
        <QueueView articles={articles} />
      </Suspense>
    );
  } catch (error) {
    return (
      <Suspense fallback={<SavedFallback />}>
        <QueueView
          articles={[]}
          loadError={readerErrorMessage(error, "Could not load articles.")}
        />
      </Suspense>
    );
  }
}

export default function SavedPage() {
  return (
    <Suspense fallback={<SavedFallback />}>
      <SavedContent />
    </Suspense>
  );
}

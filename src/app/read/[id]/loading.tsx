import { Skeleton } from "@/components/ui/skeleton";

export default function ReadLoading() {
  return (
    <main className="relative flex min-h-dvh flex-col bg-body text-primary">
      <header className="sticky top-0 z-10 bg-body">
        <div className="mx-auto grid h-14 w-full max-w-6xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 sm:h-[3.75rem] sm:px-6">
          <div />
          <span
            className="inline-flex size-9 items-center justify-center font-serif text-[1.7rem] font-semibold leading-none tracking-[-0.04em] text-primary"
            aria-hidden="true"
          >
            Q
          </span>
          <div />
        </div>
      </header>
      <div className="article-measure w-full px-4 pb-28 pt-8 sm:px-6">
        <Skeleton className="mb-3 h-4 w-40 bg-muted" />
        <Skeleton className="mb-4 h-12 w-full bg-muted" />
        <Skeleton className="h-32 w-full bg-muted" />
      </div>
    </main>
  );
}

import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { PageFrame } from "@/components/chrome/primitives";
import { Skeleton } from "@/components/ui/skeleton";

const FEED_ROW_WIDTHS = [
  { title: "w-4/5", meta: "w-36" },
  { title: "w-3/4", meta: "w-28" },
  { title: "w-5/6", meta: "w-40" },
  { title: "w-2/3", meta: "w-32" },
  { title: "w-4/5", meta: "w-24" },
  { title: "w-3/5", meta: "w-36" },
] as const;

export function ArticleRowSkeletonList({ count = 6 }: { count?: number }) {
  return (
    <VStack as="ul" gap={0.5} className="w-full" aria-hidden="true">
      {FEED_ROW_WIDTHS.slice(0, count).map((row, index) => (
        <li key={index} className="queue-row gap-3">
          <HStack gap={3} vAlign="center" className="w-full">
            <Skeleton className="size-10 shrink-0 rounded-[10px]" />
            <VStack gap={1.5} className="min-w-0 flex-1">
              <Skeleton className={`h-4 ${row.title} rounded-md`} />
              <Skeleton className={`h-3 ${row.meta} rounded-md`} />
            </VStack>
          </HStack>
        </li>
      ))}
    </VStack>
  );
}

export function HomeSkeleton() {
  return (
    <PageFrame label="Loading home" className="gap-6 sm:gap-7">
      <VStack
        as="section"
        gap={0}
        aria-busy="true"
        aria-label="Loading highlights"
        className="min-w-0"
      >
        <section className="queue-highlights min-w-0">
          <ul className="queue-highlight-scroller" aria-hidden="true">
            {Array.from({ length: 4 }).map((_, index) => (
              <li
                key={index}
                className="h-[196px] w-[156px] shrink-0 snap-start sm:h-[212px] sm:w-auto"
              >
                <Skeleton className="size-full rounded-[14px]" />
              </li>
            ))}
          </ul>
        </section>
      </VStack>

      <VStack aria-busy="true" aria-label="Loading feed" className="w-full">
        <ArticleRowSkeletonList count={6} />
      </VStack>
    </PageFrame>
  );
}

export function SavedSkeleton() {
  return (
    <PageFrame label="Loading saved articles" className="gap-5 sm:gap-6">
      <HStack hAlign="center" className="w-full" aria-hidden="true">
        <Skeleton className="h-9 w-44 rounded-lg" />
      </HStack>
      <VStack
        aria-busy="true"
        aria-label="Loading saved list"
        className="w-full"
      >
        <ArticleRowSkeletonList count={6} />
      </VStack>
    </PageFrame>
  );
}

export function BriefsSkeleton() {
  return (
    <PageFrame label="Loading research briefs" className="gap-6 sm:gap-8">
      <VStack
        as="section"
        gap={2}
        aria-busy="true"
        aria-label="Loading research briefs"
        className="w-full"
      >
        <Skeleton className="h-4 w-32 rounded-md" aria-hidden="true" />
        <ArticleRowSkeletonList count={5} />
      </VStack>
    </PageFrame>
  );
}

export function SettingsSkeleton() {
  return (
    <PageFrame label="Loading settings">
      <VStack
        gap={8}
        aria-busy="true"
        aria-label="Loading settings"
        className="w-full md:gap-10"
      >
        <VStack gap={6} aria-hidden="true">
          <Skeleton className="h-8 w-28 rounded-lg" />

          <VStack gap={3}>
            <Skeleton className="h-6 w-20 rounded-md" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </VStack>
        </VStack>

        <VStack gap={3} aria-hidden="true">
          <HStack gap={2} hAlign="between" vAlign="center">
            <Skeleton className="h-6 w-24 rounded-md" />
            <Skeleton className="h-4 w-10 rounded-md" />
          </HStack>
          <Skeleton className="h-4 w-64 rounded-md" />
          <HStack gap={2} vAlign="center" className="w-full">
            <StackItem size="fill">
              <Skeleton className="h-10 w-full rounded-lg" />
            </StackItem>
            <StackItem size="static">
              <Skeleton className="h-10 w-16 rounded-lg" />
            </StackItem>
          </HStack>
          <VStack gap={0}>
            {Array.from({ length: 2 }).map((_, index) => (
              <HStack
                key={index}
                gap={3}
                hAlign="between"
                vAlign="center"
                paddingBlock={3}
                className="border-b border-border last:border-b-0"
              >
                <VStack gap={1.5} className="min-w-0 flex-1">
                  <Skeleton className="h-4 w-36 rounded-md" />
                  <Skeleton className="h-3 w-56 rounded-md" />
                </VStack>
                <Skeleton className="h-8 w-16 rounded-lg" />
              </HStack>
            ))}
          </VStack>
        </VStack>

        <VStack gap={3} aria-hidden="true">
          <HStack gap={2} hAlign="between" vAlign="center">
            <Skeleton className="h-6 w-20 rounded-md" />
            <Skeleton className="h-4 w-10 rounded-md" />
          </HStack>
          <Skeleton className="h-4 w-56 rounded-md" />
          <HStack gap={2} vAlign="center" className="w-full">
            <StackItem size="fill">
              <Skeleton className="h-10 w-full rounded-lg" />
            </StackItem>
            <StackItem size="static">
              <Skeleton className="h-10 w-16 rounded-lg" />
            </StackItem>
          </HStack>
          <HStack gap={2} wrap="wrap">
            <Skeleton className="h-7 w-16 rounded-full" />
            <Skeleton className="h-7 w-24 rounded-full" />
            <Skeleton className="h-7 w-20 rounded-full" />
          </HStack>
        </VStack>

        <VStack gap={3} aria-hidden="true">
          <Skeleton className="h-6 w-28 rounded-md" />
          <Skeleton className="h-4 w-72 rounded-md" />
          <VStack gap={0} className="rounded-xl border border-border">
            {Array.from({ length: 3 }).map((_, index) => (
              <HStack
                key={index}
                gap={4}
                hAlign="between"
                vAlign="center"
                padding={4}
                className="border-b border-border last:border-b-0"
              >
                <VStack gap={1.5} className="min-w-0 flex-1">
                  <Skeleton className="h-4 w-36 rounded-md" />
                  <Skeleton className="h-3 w-64 rounded-md" />
                </VStack>
                <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
              </HStack>
            ))}
          </VStack>
        </VStack>
      </VStack>
    </PageFrame>
  );
}

export function ReaderSkeleton() {
  return (
    <VStack
      as="section"
      aria-busy="true"
      aria-label="Loading article"
      className="article-shell relative flex-1"
    >
      <VStack
        gap={0}
        aria-hidden="true"
        className="article-measure w-full px-5 pb-28 pt-5 sm:px-6 md:pb-32 md:pt-7"
      >
        <VStack gap={2} className="w-full">
          <Skeleton className="h-8 w-full rounded-lg sm:h-9" />
          <Skeleton className="h-8 w-3/4 rounded-lg sm:h-9" />
        </VStack>

        <Skeleton className="mt-3 h-4 w-36 rounded-md" />

        <VStack gap={6} className="mt-7 w-full">
          <VStack gap={2} className="w-full">
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-11/12 rounded-md" />
            <Skeleton className="h-4 w-4/5 rounded-md" />
          </VStack>

          <VStack gap={2} className="w-full">
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-5/6 rounded-md" />
            <Skeleton className="h-4 w-11/12 rounded-md" />
            <Skeleton className="h-4 w-2/3 rounded-md" />
          </VStack>

          <VStack gap={2} className="w-full">
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-11/12 rounded-md" />
            <Skeleton className="h-4 w-3/4 rounded-md" />
          </VStack>
        </VStack>
      </VStack>
    </VStack>
  );
}

export function ChatSkeleton() {
  return (
    <PageFrame label="Loading chat" className="min-h-0 flex-1 justify-end">
      <VStack
        gap={4}
        aria-busy="true"
        aria-label="Loading chat"
        className="w-full"
      >
        <VStack gap={3} aria-hidden="true" className="w-full pb-4">
          <Skeleton className="h-10 w-64 rounded-2xl" />
          <HStack hAlign="end" className="w-full">
            <Skeleton className="h-10 w-48 rounded-2xl" />
          </HStack>
          <Skeleton className="h-16 w-80 max-w-full rounded-2xl" />
        </VStack>
        <Skeleton className="h-12 w-full rounded-xl" aria-hidden="true" />
      </VStack>
    </PageFrame>
  );
}

export function ExtensionConnectSkeleton() {
  return (
    <PageFrame label="Loading Safari connections">
      <VStack
        gap={6}
        hAlign="center"
        aria-busy="true"
        aria-label="Loading Safari connections"
        className="w-full pt-4"
      >
        <VStack gap={2} hAlign="center" aria-hidden="true" className="w-full">
          <Skeleton className="h-8 w-64 rounded-lg" />
          <Skeleton className="h-4 w-80 max-w-full rounded-md" />
        </VStack>
        <VStack gap={3} aria-hidden="true" className="w-full">
          <HStack hAlign="between" vAlign="center" className="w-full py-2">
            <Skeleton className="h-4 w-44 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-lg" />
          </HStack>
          <HStack hAlign="between" vAlign="center" className="w-full py-2">
            <Skeleton className="h-4 w-40 rounded-md" />
            <Skeleton className="h-9 w-24 rounded-lg" />
          </HStack>
        </VStack>
      </VStack>
    </PageFrame>
  );
}

export function MagazineSkeleton() {
  return (
    <section
      className="magazine-reader"
      data-mag-style="bauhaus"
      aria-busy="true"
      aria-label="Loading magazine"
    >
      <VStack
        gap={6}
        hAlign="center"
        className="mx-auto min-h-[calc(100svh-8rem)] w-full max-w-[45rem] px-5 pb-28 pt-8 sm:px-6"
        aria-hidden="true"
      >
        <Skeleton className="aspect-[3/4] w-full max-w-[26rem] rounded-none" />
        <VStack gap={2} hAlign="center" className="w-full max-w-md pt-4">
          <Skeleton className="h-3 w-20 rounded-md" />
          <Skeleton className="h-4 w-44 rounded-md" />
        </VStack>
        <VStack gap={3} className="w-full max-w-xl pt-4">
          <Skeleton className="h-5 w-4/5 rounded-md" />
          <Skeleton className="h-5 w-3/4 rounded-md" />
          <Skeleton className="h-5 w-5/6 rounded-md" />
          <Skeleton className="h-5 w-2/3 rounded-md" />
        </VStack>
      </VStack>
    </section>
  );
}

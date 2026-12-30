"use client";

import { useCallback, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Bookmark, BookOpen } from "lucide-react";
import Link from "next/link";
import { AddUrlForm } from "@/components/add-url-form";
import { ArticleRow } from "@/components/article-row";
import { PageFrame } from "@/components/chrome/primitives";
import { ArticleRowSkeletonList } from "@/components/page-skeletons";
import { SavedArticleRow } from "@/components/saved-article-row";
import { SavedHighlightsSection } from "@/components/saved-highlights-section";
import {
  readerApi,
  type ArticleSummary,
  type BriefSummary,
  type SavedHighlight,
  type SavedTabPayload,
} from "@/lib/reader-api";
import { briefFormatLabel } from "../../shared/research-subject";
import { hostOf } from "../../shared/text-clean";

export type SavedTab = "saved" | "highlights" | "briefs" | "bookmarks";

type FetchedTabs = {
  articles?: ArticleSummary[];
  highlights?: SavedHighlight[];
  briefs?: BriefSummary[];
  bookmarks?: ArticleSummary[];
  xConnected?: boolean;
};

const TAB_LABELS: Record<SavedTab, string> = {
  saved: "saved articles",
  highlights: "highlights",
  briefs: "research briefs",
  bookmarks: "X bookmarks",
};

export function QueueView({
  initialArticles,
  initialHighlights,
  initialBriefs,
  initialBookmarks,
  initialXConnected,
  initialTab = "saved",
  loadError = null,
}: {
  initialArticles?: ArticleSummary[];
  initialHighlights?: SavedHighlight[];
  initialBriefs?: BriefSummary[];
  initialBookmarks?: ArticleSummary[];
  initialXConnected?: boolean;
  initialTab?: SavedTab;
  loadError?: string | null;
}) {
  const [tab, setTab] = useState<SavedTab>(initialTab);
  const [addingUrl, setAddingUrl] = useState(false);
  const [fetched, setFetched] = useState<FetchedTabs>({});
  const [loadingTabs, setLoadingTabs] = useState<
    Partial<Record<SavedTab, boolean>>
  >({});
  const [tabErrors, setTabErrors] = useState<
    Partial<Record<SavedTab, string>>
  >(() => (loadError ? { [initialTab]: loadError } : {}));
  const inFlightRef = useRef<Set<SavedTab>>(new Set());

  const articles = fetched.articles ?? initialArticles;
  const highlights = fetched.highlights ?? initialHighlights;
  const briefs = fetched.briefs ?? initialBriefs;
  const bookmarks = fetched.bookmarks ?? initialBookmarks;
  const xConnected = fetched.xConnected ?? initialXConnected ?? false;

  const isTabLoaded = useCallback(
    (target: SavedTab): boolean => {
      switch (target) {
        case "saved":
          return articles !== undefined;
        case "highlights":
          return highlights !== undefined;
        case "briefs":
          return briefs !== undefined;
        case "bookmarks":
          return bookmarks !== undefined;
      }
    },
    [articles, highlights, briefs, bookmarks],
  );

  const loadTab = useCallback(
    async (target: SavedTab, force = false) => {
      if (!force && isTabLoaded(target)) {
        return;
      }
      if (inFlightRef.current.has(target)) {
        return;
      }
      inFlightRef.current.add(target);
      setLoadingTabs((current) => ({ ...current, [target]: true }));
      setTabErrors((current) => {
        if (!current[target]) return current;
        const next = { ...current };
        delete next[target];
        return next;
      });
      try {
        const data = await readerApi<SavedTabPayload>(
          `/api/saved?tab=${encodeURIComponent(target)}`,
        );
        if (data.tab === "saved") {
          setFetched((current) => ({ ...current, articles: data.articles }));
        } else if (data.tab === "highlights") {
          setFetched((current) => ({
            ...current,
            highlights: data.highlights,
          }));
        } else if (data.tab === "briefs") {
          setFetched((current) => ({ ...current, briefs: data.briefs }));
        } else {
          setFetched((current) => ({
            ...current,
            bookmarks: data.bookmarks,
            xConnected: data.xConnected,
          }));
        }
      } catch (caught) {
        const message =
          caught instanceof Error
            ? caught.message
            : `Could not load ${TAB_LABELS[target]}.`;
        setTabErrors((current) => ({ ...current, [target]: message }));
      } finally {
        inFlightRef.current.delete(target);
        setLoadingTabs((current) => ({ ...current, [target]: false }));
      }
    },
    [isTabLoaded],
  );

  const handleTabChange = useCallback(
    (nextTab: SavedTab) => {
      setTab(nextTab);
      if (!isTabLoaded(nextTab)) {
        void loadTab(nextTab);
      }
    },
    [isTabLoaded, loadTab],
  );

  const activeError = tabErrors[tab] ?? null;
  const activeLoading = Boolean(loadingTabs[tab]) || (!activeError && !isTabLoaded(tab));

  return (
    <PageFrame label="Saved articles" className="gap-5 sm:gap-6">
      <Heading level={1} className="sr-only text-3xl">
        Saved
      </Heading>

      <HStack hAlign="center" className="w-full">
        <SegmentedControl
          label="Library view"
          size="sm"
          value={tab}
          onChange={(value) => handleTabChange(value as SavedTab)}
        >
          <SegmentedControlItem value="saved" label="Saved" />
          <SegmentedControlItem value="highlights" label="Highlights" />
          <SegmentedControlItem value="briefs" label="Briefs" />
          <SegmentedControlItem value="bookmarks" label="Bookmarks" />
        </SegmentedControl>
      </HStack>

      {activeError ? (
        <VStack gap={3} paddingBlock={6} hAlign="start" className="w-full">
          <Text as="p" className="text-destructive" role="alert">
            {activeError}
          </Text>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            label="Retry"
            onClick={() => void loadTab(tab, true)}
          />
        </VStack>
      ) : activeLoading ? (
        <VStack
          aria-busy="true"
          aria-label={`Loading ${TAB_LABELS[tab]}`}
          className="w-full"
        >
          <ArticleRowSkeletonList count={6} />
        </VStack>
      ) : tab === "saved" ? (
        (articles?.length ?? 0) === 0 ? (
          <VStack gap={6} paddingBlock={8} hAlign="center" className="w-full">
            <EmptyState
              headingLevel={2}
              icon={<Bookmark className="size-6" strokeWidth={1.75} />}
              title="Nothing saved yet"
              description="Save an article URL to read it distraction-free, or browse fresh picks on Home."
              actions={
                <>
                  <Button
                    label={addingUrl ? "Hide URL form" : "Save a URL"}
                    variant="primary"
                    onClick={() => setAddingUrl((open) => !open)}
                  />
                  <Button
                    as={Link}
                    href="/"
                    label="Browse Home"
                    variant="secondary"
                  />
                </>
              }
            />
            {addingUrl ? (
              <VStack className="w-full max-w-lg">
                <AddUrlForm onCancel={() => setAddingUrl(false)} />
              </VStack>
            ) : null}
          </VStack>
        ) : (
          <VStack as="ul" gap={0.5} className="w-full">
            {(articles ?? []).map((article) => (
              <SavedArticleRow key={article._id} article={article} />
            ))}
          </VStack>
        )
      ) : tab === "highlights" ? (
        <SavedHighlightsSection
          initialHighlights={highlights ?? []}
          hasSavedArticles={articles !== undefined ? articles.length > 0 : true}
          onSwitchToSaved={() => handleTabChange("saved")}
        />
      ) : tab === "briefs" ? (
        (briefs?.length ?? 0) === 0 ? (
          <VStack gap={6} paddingBlock={8} hAlign="center" className="w-full">
            <EmptyState
              headingLevel={2}
              icon={<BookOpen className="size-6" strokeWidth={1.75} />}
              title="No research briefs yet"
              description="As you read articles in Queue, research briefs synthesize themes from your reading history."
              actions={
                <>
                  <Button
                    as={Link}
                    href="/"
                    label="Browse Home"
                    variant="primary"
                  />
                  <Button
                    as={Link}
                    href="/settings"
                    label="Brief settings"
                    variant="secondary"
                  />
                </>
              }
            />
          </VStack>
        ) : (
          <VStack as="ul" gap={0.5} className="w-full">
            {(briefs ?? []).map((brief) => {
              const baseSource = brief.source || "Brief";
              const sourceLabel = brief.format
                ? `${baseSource} · ${briefFormatLabel(brief.format)}`
                : baseSource;
              return (
                <ArticleRow
                  key={brief._id}
                  hideBookmark
                  article={{
                    title: brief.title,
                    href: `/read/${brief._id}`,
                    url: brief.url,
                    saved: true,
                    source: sourceLabel,
                    host: hostOf(brief.url),
                    imageUrl: brief.imageUrl,
                    excerpt: brief.excerpt,
                    publishedAt: brief.publishedAt ?? brief._creationTime,
                    wordCount: brief.wordCount,
                  }}
                />
              );
            })}
          </VStack>
        )
      ) : (bookmarks?.length ?? 0) === 0 ? (
        <VStack gap={6} paddingBlock={8} hAlign="center" className="w-full">
          <EmptyState
            headingLevel={2}
            icon={<Bookmark className="size-6" strokeWidth={1.75} />}
            title="No X bookmarks yet"
            description={
              xConnected
                ? "Your connected X account has no synced bookmarks yet. Sync now in Settings or bookmark posts on X."
                : "Connect your X account in Settings to automatically import bookmarked articles and posts."
            }
            actions={
              <Button
                as={Link}
                href="/settings"
                label={xConnected ? "Manage X sync" : "Connect X in Settings"}
                variant="primary"
              />
            }
          />
        </VStack>
      ) : (
        <VStack as="ul" gap={0.5} className="w-full">
          {(bookmarks ?? []).map((bookmark) => (
            <SavedArticleRow key={bookmark._id} article={bookmark} />
          ))}
        </VStack>
      )}
    </PageFrame>
  );
}

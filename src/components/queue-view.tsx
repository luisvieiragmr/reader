"use client";

import { useState } from "react";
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
import { SavedArticleRow } from "@/components/saved-article-row";
import { SavedHighlightsSection } from "@/components/saved-highlights-section";
import type {
  ArticleSummary,
  BriefSummary,
  SavedHighlight,
} from "@/lib/reader-api";
import { briefFormatLabel } from "../../shared/research-subject";
import { hostOf } from "../../shared/text-clean";

export type SavedTab = "saved" | "highlights" | "briefs" | "bookmarks";

export function QueueView({
  articles,
  highlights = [],
  briefs = [],
  bookmarks = [],
  xConnected = false,
  initialTab = "saved",
  loadError = null,
}: {
  articles: ArticleSummary[];
  highlights?: SavedHighlight[];
  briefs?: BriefSummary[];
  bookmarks?: ArticleSummary[];
  xConnected?: boolean;
  initialTab?: SavedTab;
  loadError?: string | null;
}) {
  const [tab, setTab] = useState<SavedTab>(initialTab);
  const [addingUrl, setAddingUrl] = useState(false);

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
            onChange={(value) => setTab(value as SavedTab)}
          >
            <SegmentedControlItem value="saved" label="Saved" />
            <SegmentedControlItem value="highlights" label="Highlights" />
            <SegmentedControlItem value="briefs" label="Briefs" />
            <SegmentedControlItem value="bookmarks" label="Bookmarks" />
          </SegmentedControl>
        </HStack>

        {loadError ? (
          <VStack paddingBlock={6}>
            <Text as="p" className="text-destructive" role="alert">
              {loadError}
            </Text>
          </VStack>
        ) : tab === "saved" ? (
          articles.length === 0 ? (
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
              {articles.map((article) => (
                <SavedArticleRow key={article._id} article={article} />
              ))}
            </VStack>
          )
        ) : tab === "highlights" ? (
          <SavedHighlightsSection
            initialHighlights={highlights}
            hasSavedArticles={articles.length > 0}
            onSwitchToSaved={() => setTab("saved")}
          />
        ) : tab === "briefs" ? (
          briefs.length === 0 ? (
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
              {briefs.map((brief) => {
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
        ) : bookmarks.length === 0 ? (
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
            {bookmarks.map((bookmark) => (
              <SavedArticleRow key={bookmark._id} article={bookmark} />
            ))}
          </VStack>
        )}
    </PageFrame>
  );
}

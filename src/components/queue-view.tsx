"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Bookmark } from "lucide-react";
import Link from "next/link";
import { AddUrlForm } from "@/components/add-url-form";
import { AppChrome } from "@/components/app-chrome";
import {
  PageFrame,
  SectionHeader,
} from "@/components/chrome/primitives";
import { SavedArticleRow } from "@/components/saved-article-row";
import type { ArticleSummary } from "@/lib/reader-api";

export function QueueView({
  articles,
  loadError = null,
}: {
  articles: ArticleSummary[];
  loadError?: string | null;
}) {
  const [addingUrl, setAddingUrl] = useState(false);
  const groups = groupArticles(articles);

  return (
    <AppChrome>
      <PageFrame label="Saved articles" className="gap-6 sm:gap-8">
        <Heading level={1} className="sr-only text-3xl">
          Saved
        </Heading>
        {loadError ? (
          <VStack paddingBlock={6}>
            <Text as="p" className="text-destructive" role="alert">
              {loadError}
            </Text>
          </VStack>
        ) : articles.length === 0 ? (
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
          <VStack gap={6} className="w-full">
            {groups.map((group) => (
              <VStack
                key={group.label}
                as="section"
                gap={2}
                aria-labelledby={`saved-${group.label}`}
              >
                <SectionHeader
                  id={`saved-${group.label}`}
                  title={group.label}
                />
                <VStack as="ul" gap={0}>
                  {group.items.map((article) => (
                    <SavedArticleRow key={article._id} article={article} />
                  ))}
                </VStack>
              </VStack>
            ))}
          </VStack>
        )}
      </PageFrame>
    </AppChrome>
  );
}

function groupArticles(articles: ArticleSummary[]) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);
  const today = startOfToday.getTime();
  const yesterday = startOfYesterday.getTime();
  const groups = [
    { label: "Today", items: [] as ArticleSummary[] },
    { label: "Yesterday", items: [] as ArticleSummary[] },
    { label: "Older", items: [] as ArticleSummary[] },
  ];
  for (const article of articles) {
    if (article._creationTime >= today) {
      groups[0].items.push(article);
    } else if (article._creationTime >= yesterday) {
      groups[1].items.push(article);
    } else {
      groups[2].items.push(article);
    }
  }
  return groups.filter((group) => group.items.length > 0);
}

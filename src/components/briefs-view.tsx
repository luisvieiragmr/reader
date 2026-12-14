"use client";

import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { BookOpen } from "lucide-react";
import Link from "next/link";
import { AppChrome } from "@/components/app-chrome";
import { ArticleRow } from "@/components/article-row";
import {
  PageFrame,
  SectionHeader,
} from "@/components/chrome/primitives";
import type { BriefSummary } from "@/lib/reader-api";
import { briefFormatLabel } from "../../shared/research-subject";
import { hostOf } from "../../shared/text-clean";

export function BriefsView({
  briefs,
  loadError = null,
}: {
  briefs: BriefSummary[];
  loadError?: string | null;
}) {
  return (
    <AppChrome>
      <PageFrame label="Research briefs" className="gap-6 sm:gap-8">
        <Heading level={1} className="sr-only text-3xl">
          Research briefs
        </Heading>
        {loadError ? (
          <VStack paddingBlock={6}>
            <Text as="p" className="text-destructive" role="alert">
              {loadError}
            </Text>
          </VStack>
        ) : briefs.length === 0 ? (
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
          <VStack as="section" gap={2} aria-labelledby="briefs-heading">
            <SectionHeader id="briefs-heading" title="Research briefs" />
            <VStack as="ul" gap={0}>
              {briefs.map((brief) => {
                const baseSource = brief.source || "Brief";
                const sourceLabel = brief.format
                  ? `${baseSource} · ${briefFormatLabel(brief.format)}`
                  : baseSource;
                return (
                  <ArticleRow
                    key={brief._id}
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
          </VStack>
        )}
      </PageFrame>
    </AppChrome>
  );
}

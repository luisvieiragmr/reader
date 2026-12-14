"use client";

import { useState } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Bookmark, X } from "lucide-react";
import Link from "next/link";
import { saveArticleUrl, saveFindAction } from "@/app/actions";
import { imageSlot, resizedImage } from "@/lib/resized-image";
import {
  cleanDisplayText,
  cleanExcerpt,
  formatReadTime,
  formatShortDateUtc,
} from "../../shared/text-clean";

export type ReadingArticle = {
  title: string;
  href: string;
  source: string;
  url?: string;
  saved?: boolean;
  host?: string;
  imageUrl?: string;
  excerpt?: string;
  publishedAt?: number;
  wordCount?: number;
};

const coverClass =
  "size-20 shrink-0 rounded-lg object-cover sm:size-24 md:size-28 xl:size-32";

function ArticleCover({
  imageUrl,
  fallbackLetter,
}: {
  imageUrl?: string;
  fallbackLetter: string;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  const hasImage = Boolean(imageUrl) && failedImage !== imageUrl;

  if (hasImage && imageUrl) {
    return (
      // Article images can come from any of the user's source sites.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={resizedImage(imageUrl, imageSlot.cover)}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailedImage(imageUrl)}
        className={coverClass}
      />
    );
  }

  return (
    <VStack
      hAlign="center"
      vAlign="center"
      aria-hidden="true"
      className={`${coverClass} bg-muted`}
    >
      <Text weight="medium" className="text-xl md:text-2xl">
        {fallbackLetter}
      </Text>
    </VStack>
  );
}

function SourceMark({ host }: { host?: string }) {
  const [failedHost, setFailedHost] = useState<string>();
  if (!host || failedHost === host) {
    return null;
  }

  return (
    // Publisher icons are loaded from the source host.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedHost(host)}
      className="size-4 shrink-0 rounded-sm"
    />
  );
}

export function ArticleRow({
  article,
  pending = false,
  findId,
  onDismiss,
}: {
  article: ReadingArticle;
  pending?: boolean;
  findId?: string;
  onDismiss?: () => void;
}) {
  const title = cleanDisplayText(article.title);
  const source = cleanDisplayText(article.source);
  const excerpt = cleanExcerpt(article.excerpt);
  const fallbackLetter = (source || title || "A").charAt(0).toUpperCase();
  const metadata = [
    formatShortDateUtc(article.publishedAt),
    formatReadTime(article.wordCount),
  ]
    .filter(Boolean)
    .join(" · ");
  const [saved, setSaved] = useState(Boolean(article.saved));
  const [saving, setSaving] = useState(false);
  const isBrief = Boolean(article.url?.startsWith("urn:reader:brief:"));
  const showBookmark = !article.url?.startsWith("urn:reader:");
  const showDismiss = Boolean(
    onDismiss && ((findId && !saved) || isBrief),
  );

  async function onSave() {
    if (saving || saved || !showBookmark) {
      return;
    }
    setSaved(true);
    if (!findId && !article.url) {
      return;
    }
    setSaving(true);
    try {
      if (findId) {
        const result = await saveFindAction(findId, article.url);
        if ("error" in result || !result.id) {
          setSaved(false);
        }
        return;
      }
      if (!article.url) {
        return;
      }
      const result = await saveArticleUrl(article.url);
      if ("error" in result) {
        setSaved(false);
      }
    } catch {
      setSaved(false);
    } finally {
      setSaving(false);
    }
  }

  const rowContent = (
    <HStack
      gap={3}
      vAlign="start"
      className={pending ? "w-full opacity-70 md:gap-5" : "w-full md:gap-5"}
    >
      <ArticleCover imageUrl={article.imageUrl} fallbackLetter={fallbackLetter} />
      <VStack gap={1} className="min-w-0 flex-1">
        <HStack gap={2} vAlign="center">
          <SourceMark host={article.host} />
          <Text type="supporting" maxLines={1} hasTruncateTooltip={false}>
            {source}
          </Text>
        </HStack>
        <Heading
          level={3}
          maxLines={2}
          hasTruncateTooltip={false}
          className="text-balance text-base font-semibold leading-snug md:text-lg"
        >
          {title}
        </Heading>
        {excerpt && (
          <Text
            as="p"
            color="secondary"
            maxLines={2}
            hasTruncateTooltip={false}
            className="text-sm leading-snug"
          >
            {excerpt}
          </Text>
        )}
        {metadata && <Text type="supporting">{metadata}</Text>}
      </VStack>
    </HStack>
  );

  return (
    <HStack
      as="li"
      gap={2}
      vAlign="start"
      paddingBlock={3}
      className="border-b border-border last:border-b-0"
    >
      {pending ? (
        <VStack aria-busy="true" className="min-w-0 flex-1">
          {rowContent}
        </VStack>
      ) : (
        <Link
          href={article.href}
          className="group queue-focus block min-w-0 flex-1 rounded-sm"
        >
          {rowContent}
        </Link>
      )}
      {showBookmark || showDismiss ? (
        <HStack gap={1} vAlign="center" className="mt-0.5 shrink-0">
          {showBookmark ? (
            <button
              type="button"
              className="queue-focus queue-chrome-icon"
              aria-label={saved ? `Saved ${title}` : `Save ${title}`}
              aria-pressed={saved}
              data-active={saved || undefined}
              disabled={pending || saving}
              onClick={onSave}
            >
              <Bookmark
                className="size-3.5"
                strokeWidth={1.8}
                fill={saved ? "currentColor" : "none"}
              />
            </button>
          ) : null}
          {showDismiss ? (
            <button
              type="button"
              className="queue-focus queue-chrome-icon"
              aria-label={`Dismiss ${title}`}
              disabled={pending || saving}
              onClick={onDismiss}
            >
              <X className="size-3.5" strokeWidth={1.8} />
            </button>
          ) : null}
        </HStack>
      ) : null}
    </HStack>
  );
}

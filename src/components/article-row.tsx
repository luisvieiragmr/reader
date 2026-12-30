"use client";

import { useState } from "react";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Bookmark } from "lucide-react";
import Link from "next/link";
import { FindFeedback } from "@/components/find-feedback";
import type { FindVote } from "@/lib/reader-api";
import { saveArticleUrl, saveFindAction } from "@/app/actions";
import {
  imageSlot,
  isDirectStorageImage,
  resizedImage,
} from "@/lib/resized-image";
import {
  cleanDisplayText,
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

const markClass =
  "size-10 shrink-0 rounded-[10px] object-cover shadow-[inset_0_0_0_1px_var(--card-ring)]";

export function ArticleMark({
  imageUrl,
  host,
  fallbackLetter,
}: {
  imageUrl?: string;
  host?: string;
  fallbackLetter: string;
}) {
  const [directFallbackFor, setDirectFallbackFor] = useState<string>();
  const [failedImage, setFailedImage] = useState<string>();
  const [failedHost, setFailedHost] = useState<string>();
  const hasImage = Boolean(imageUrl) && failedImage !== imageUrl;
  const hasFavicon = Boolean(host) && failedHost !== host;

  if (hasImage && imageUrl) {
    const useDirect =
      isDirectStorageImage(imageUrl) || directFallbackFor === imageUrl;
    return (
      // Article images can come from any of the user's source sites or Convex Storage.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={useDirect ? imageUrl : resizedImage(imageUrl, imageSlot.saved)}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => {
          if (!useDirect) {
            setDirectFallbackFor(imageUrl);
          } else {
            setFailedImage(imageUrl);
          }
        }}
        className={markClass}
      />
    );
  }

  if (hasFavicon && host) {
    return (
      <VStack
        hAlign="center"
        vAlign="center"
        aria-hidden="true"
        className="size-10 shrink-0 rounded-[10px] bg-muted shadow-[inset_0_0_0_1px_var(--card-ring)]"
      >
        {/* Publisher icons are loaded from the source host. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedHost(host)}
          className="size-5 rounded-sm object-contain"
        />
      </VStack>
    );
  }

  return (
    <VStack
      hAlign="center"
      vAlign="center"
      aria-hidden="true"
      className="size-10 shrink-0 rounded-[10px] bg-muted shadow-[inset_0_0_0_1px_var(--card-ring)]"
    >
      <Text weight="semibold" className="text-[13px] text-foreground">
        {fallbackLetter}
      </Text>
    </VStack>
  );
}

export function ArticleRow({
  article,
  pending = false,
  findId,
  vote,
  hideBookmark = false,
}: {
  article: ReadingArticle;
  pending?: boolean;
  findId?: string;
  vote?: FindVote;
  hideBookmark?: boolean;
}) {
  const title = cleanDisplayText(article.title);
  const source = cleanDisplayText(article.source || article.host || "");
  const hostLabel = article.host ? cleanDisplayText(article.host) : "";
  const fallbackLetter = (hostLabel || source || title || "Q")
    .charAt(0)
    .toUpperCase();
  const readTime = formatReadTime(article.wordCount)?.replace(/ read$/, "");
  const shortDate = formatShortDateUtc(article.publishedAt);
  const metadata = [source, readTime || shortDate].filter(Boolean).join(" · ");
  const [saved, setSaved] = useState(Boolean(article.saved));
  const [saving, setSaving] = useState(false);
  const showBookmark = !hideBookmark && !article.url?.startsWith("urn:reader:");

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
      vAlign="center"
      className={pending ? "w-full opacity-70" : "w-full"}
    >
      <ArticleMark
        imageUrl={article.imageUrl}
        host={article.host}
        fallbackLetter={fallbackLetter}
      />
      <VStack gap={0.5} className="min-w-0 flex-1">
        <span className="truncate text-[14.5px] font-medium leading-snug text-foreground sm:text-[15px]">
          {title}
        </span>
        {metadata ? (
          <span className="truncate text-[12.5px] leading-snug text-muted-foreground">
            {metadata}
          </span>
        ) : null}
      </VStack>
    </HStack>
  );

  return (
    <li className="group/row queue-row gap-2">
      {pending ? (
        <VStack aria-busy="true" className="min-w-0 flex-1">
          {rowContent}
        </VStack>
      ) : (
        <Link
          href={article.href}
          className="queue-focus block min-w-0 flex-1 rounded-lg"
        >
          {rowContent}
        </Link>
      )}
      {findId && !pending ? (
        <FindFeedback findId={findId} title={title} vote={vote} />
      ) : null}
      {showBookmark ? (
        <button
          type="button"
          className="queue-focus queue-chrome-icon shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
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
    </li>
  );
}

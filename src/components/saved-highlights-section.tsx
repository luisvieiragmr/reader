"use client";

import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Check, Copy, Highlighter, Trash2 } from "lucide-react";
import Link from "next/link";
import { deleteHighlightAction } from "@/app/actions";
import { ChromeIconButton } from "@/components/chrome/primitives";
import { HIGHLIGHT_COLORS } from "@/components/highlight-popover";
import type { HighlightColor, SavedHighlight } from "@/lib/reader-api";
import {
  cleanDisplayText,
  formatShortDateUtc,
  hostOf,
} from "../../shared/text-clean";

export function SavedHighlightsSection({
  initialHighlights,
  hasSavedArticles,
  onSwitchToSaved,
}: {
  initialHighlights: SavedHighlight[];
  hasSavedArticles: boolean;
  onSwitchToSaved: () => void;
}) {
  const [highlights, setHighlights] =
    useState<SavedHighlight[]>(initialHighlights);
  const [colorFilter, setColorFilter] = useState<HighlightColor | "all">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const distinctColors = useMemo(() => {
    const used = new Set<HighlightColor>();
    for (const item of highlights) {
      used.add(item.color ?? "yellow");
    }
    return used;
  }, [highlights]);

  const activeFilter =
    colorFilter !== "all" && !distinctColors.has(colorFilter)
      ? "all"
      : colorFilter;

  const visibleHighlights = useMemo(
    () =>
      activeFilter === "all"
        ? highlights
        : highlights.filter((item) => (item.color ?? "yellow") === activeFilter),
    [highlights, activeFilter],
  );

  async function handleCopy(item: SavedHighlight) {
    try {
      await navigator.clipboard.writeText(item.quote);
      setCopiedId(item._id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === item._id ? null : current));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  async function handleDelete(item: SavedHighlight) {
    setBusyId(item._id);
    setError(null);
    const previous = highlights;
    setHighlights((current) => current.filter((row) => row._id !== item._id));
    try {
      const result = await deleteHighlightAction(
        item._id,
        item.articleId,
        item.magazineIssueNumber,
      );
      if ("error" in result) {
        setHighlights(previous);
        setError(result.error);
      }
    } catch (caught) {
      setHighlights(previous);
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not delete highlight.",
      );
    } finally {
      setBusyId(null);
    }
  }

  if (highlights.length === 0) {
    return (
      <VStack gap={6} paddingBlock={8} hAlign="center" className="w-full">
        <EmptyState
          headingLevel={2}
          icon={<Highlighter className="size-6" strokeWidth={1.75} />}
          title="No highlights yet"
          description="Select any passage while reading an article or magazine to save a highlight."
          actions={
            hasSavedArticles ? (
              <Button
                label="Open Saved articles"
                variant="primary"
                onClick={onSwitchToSaved}
              />
            ) : (
              <Button
                as={Link}
                href="/"
                label="Browse Home"
                variant="primary"
              />
            )
          }
        />
      </VStack>
    );
  }

  return (
    <VStack gap={3} className="w-full">
      <HStack
        gap={3}
        hAlign="between"
        vAlign="center"
        wrap="wrap"
        className="w-full"
      >
        <Text color="secondary" className="text-xs font-medium">
          {visibleHighlights.length}{" "}
          {visibleHighlights.length === 1 ? "highlight" : "highlights"}
        </Text>

        {distinctColors.size > 1 ? (
          <HStack
            gap={1.5}
            vAlign="center"
            role="group"
            aria-label="Filter highlights by color"
          >
            <Button
              type="button"
              size="sm"
              variant={activeFilter === "all" ? "secondary" : "ghost"}
              label="All"
              onClick={() => setColorFilter("all")}
            />
            {HIGHLIGHT_COLORS.filter((swatch) =>
              distinctColors.has(swatch.value),
            ).map((swatch) => (
              <button
                key={swatch.value}
                type="button"
                className="queue-focus highlight-swatch"
                data-color={swatch.value}
                data-selected={activeFilter === swatch.value || undefined}
                aria-label={`Filter by ${swatch.label.toLowerCase()} highlights`}
                aria-pressed={activeFilter === swatch.value}
                onClick={() =>
                  setColorFilter((current) =>
                    current === swatch.value ? "all" : swatch.value,
                  )
                }
              />
            ))}
          </HStack>
        ) : null}
      </HStack>

      {error ? (
        <Text as="p" className="text-sm text-destructive" role="alert">
          {error}
        </Text>
      ) : null}

      <VStack as="ul" gap={0} className="w-full">
        {visibleHighlights.map((item) => {
          const color = item.color ?? "yellow";
          const isBusy = busyId === item._id;
          const href = item.articleId
            ? `/read/${item.articleId}?highlight=${encodeURIComponent(item._id)}`
            : typeof item.magazineIssueNumber === "number"
              ? `/magazine/${item.magazineIssueNumber}?highlight=${encodeURIComponent(item._id)}${
                  item.magazinePieceSlug
                    ? `#${encodeURIComponent(item.magazinePieceSlug)}`
                    : ""
                }`
              : `/magazine?highlight=${encodeURIComponent(item._id)}`;
          const articleTitle = cleanDisplayText(item.articleTitle);
          const source = cleanDisplayText(
            hostOf(item.articleUrl) ||
              item.articleSource ||
              item.articleAuthor ||
              "",
          );
          const dateLabel = formatShortDateUtc(item._creationTime);
          const meta = [source, dateLabel].filter(Boolean).join(" · ");

          return (
            <VStack
              as="li"
              key={item._id}
              gap={2}
              paddingBlock={4}
              className="group/hl w-full border-b border-border last:border-b-0"
            >
              <Link
                href={href}
                className="queue-focus highlight-accent block w-full rounded-r-md pl-3.5 transition-opacity hover:opacity-85"
                data-color={color}
              >
                <Text
                  as="span"
                  className="block font-serif text-[16px] leading-relaxed text-foreground sm:text-[17px]"
                >
                  {item.quote}
                </Text>
              </Link>

              <HStack
                gap={3}
                hAlign="between"
                vAlign="center"
                className="w-full pl-3.5"
              >
                <Link
                  href={href}
                  className="queue-focus min-w-0 flex-1 rounded-sm"
                >
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    <Text
                      maxLines={1}
                      hasTruncateTooltip={false}
                      className="text-xs font-medium text-foreground transition-colors hover:underline"
                    >
                      {articleTitle}
                    </Text>
                    {meta ? (
                      <Text color="secondary" className="text-xs">
                        {meta}
                      </Text>
                    ) : null}
                  </HStack>
                </Link>

                <HStack
                  gap={0.5}
                  vAlign="center"
                  className="shrink-0 opacity-80 transition-opacity sm:opacity-0 sm:group-hover/hl:opacity-100 sm:group-focus-within/hl:opacity-100"
                >
                  <ChromeIconButton
                    aria-label={
                      copiedId === item._id ? "Copied quote" : "Copy quote"
                    }
                    onClick={() => void handleCopy(item)}
                  >
                    {copiedId === item._id ? (
                      <Check className="size-3.5" strokeWidth={2} />
                    ) : (
                      <Copy className="size-3.5" strokeWidth={1.8} />
                    )}
                  </ChromeIconButton>
                  <ChromeIconButton
                    aria-label="Delete highlight"
                    disabled={isBusy}
                    onClick={() => void handleDelete(item)}
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.8} />
                  </ChromeIconButton>
                </HStack>
              </HStack>
            </VStack>
          );
        })}
      </VStack>
    </VStack>
  );
}

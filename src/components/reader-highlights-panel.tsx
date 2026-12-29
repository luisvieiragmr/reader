"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Check, Copy, Highlighter, Trash2 } from "lucide-react";
import Link from "next/link";
import { ChromeIconButton } from "@/components/chrome/primitives";
import { HIGHLIGHT_COLORS } from "@/components/highlight-popover";
import type { ArticleHighlight, HighlightColor } from "@/lib/reader-api";

export function ReaderHighlightsPanel({
  highlights,
  emptyDescription = "Select any passage in this article to save a highlight.",
  itemContext,
  onJumpToHighlight,
  onUpdateColor,
  onDelete,
}: {
  highlights: ArticleHighlight[];
  emptyDescription?: string;
  itemContext?: (item: ArticleHighlight) => string | undefined;
  onJumpToHighlight: (highlightId: string) => void;
  onUpdateColor: (id: string, color: HighlightColor) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (highlights.length === 0) {
    return (
      <VStack gap={3} paddingBlock={2} className="w-full">
        <EmptyState
          isCompact
          headingLevel={3}
          icon={<Highlighter className="size-5" strokeWidth={1.75} />}
          title="No highlights yet"
          description={emptyDescription}
          actions={
            <Button
              as={Link}
              href="/saved?tab=highlights"
              label="View all highlights"
              variant="secondary"
              size="sm"
            />
          }
        />
      </VStack>
    );
  }

  async function handleCopy(item: ArticleHighlight) {
    try {
      await navigator.clipboard.writeText(item.quote);
      setCopiedId(item._id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === item._id ? null : current));
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted contexts.
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      await onDelete(id);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <VStack gap={3} className="w-full">
      <HStack gap={2} hAlign="between" vAlign="center" className="w-full">
        <Text color="secondary" className="text-xs font-medium">
          {highlights.length}{" "}
          {highlights.length === 1 ? "highlight" : "highlights"}
        </Text>
        <Link
          href="/saved?tab=highlights"
          className="queue-focus rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          All highlights
        </Link>
      </HStack>

      <VStack as="ul" gap={0} className="w-full">
        {highlights.map((item) => {
          const isBusy = busyId === item._id || item._id.startsWith("pending:");
          const color = item.color ?? "yellow";
          const contextLabel = itemContext?.(item);

          return (
            <VStack
              as="li"
              key={item._id}
              gap={2}
              paddingBlock={3}
              className="w-full border-b border-border last:border-b-0"
            >
              <button
                type="button"
                onClick={() => onJumpToHighlight(item._id)}
                className="queue-focus highlight-accent block w-full rounded-r-sm pl-3 text-left transition-opacity hover:opacity-85"
                data-color={color}
              >
                {contextLabel ? (
                  <Text
                    as="span"
                    maxLines={1}
                    hasTruncateTooltip={false}
                    color="secondary"
                    className="mb-1 block text-[11px] font-medium"
                  >
                    {contextLabel}
                  </Text>
                ) : null}
                <Text
                  as="span"
                  className="block font-serif text-[13.5px] leading-relaxed text-foreground"
                >
                  {item.quote}
                </Text>
              </button>

              <HStack
                gap={1}
                hAlign="between"
                vAlign="center"
                className="w-full pl-3"
              >
                <HStack gap={1} vAlign="center">
                  {HIGHLIGHT_COLORS.map((swatch) => (
                    <button
                      key={swatch.value}
                      type="button"
                      className="queue-focus highlight-swatch"
                      data-color={swatch.value}
                      data-selected={color === swatch.value || undefined}
                      aria-label={`Set highlight color to ${swatch.label.toLowerCase()}`}
                      aria-pressed={color === swatch.value}
                      disabled={isBusy}
                      onClick={() => void onUpdateColor(item._id, swatch.value)}
                    />
                  ))}
                </HStack>

                <HStack gap={0.5} vAlign="center">
                  <ChromeIconButton
                    aria-label={copiedId === item._id ? "Copied" : "Copy quote"}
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
                    onClick={() => void handleDelete(item._id)}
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

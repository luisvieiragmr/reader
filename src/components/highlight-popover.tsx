"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Check, Copy, Highlighter, Trash2, X } from "lucide-react";
import { ChromeIconButton } from "@/components/chrome/primitives";
import type { SelectionAnchor } from "@/lib/highlight-anchoring";
import {
  computeDockedBottomOffset,
  computeFloatingPopoverPosition,
  detectTouchHighlightLayout,
  type HighlightPopoverLayout,
} from "@/lib/highlight-interaction";
import type { ArticleHighlight, HighlightColor } from "@/lib/reader-api";

export const HIGHLIGHT_COLORS: ReadonlyArray<{
  value: HighlightColor;
  label: string;
}> = [
  { value: "yellow", label: "Yellow" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "pink", label: "Pink" },
];

export type PopoverAnchorRect = {
  x: number;
  top: number;
  bottom: number;
};

export type HighlightPopoverState =
  | {
      kind: "selection";
      anchor: SelectionAnchor;
      rect: PopoverAnchorRect;
      layout?: HighlightPopoverLayout;
    }
  | {
      kind: "existing";
      highlight: ArticleHighlight;
      rect: PopoverAnchorRect;
      layout?: HighlightPopoverLayout;
    };

export function HighlightPopover({
  state,
  layout: layoutProp,
  busy = false,
  error = null,
  onCreate,
  onUpdateColor,
  onDelete,
  onClose,
}: {
  state: HighlightPopoverState;
  layout?: HighlightPopoverLayout;
  busy?: boolean;
  error?: string | null;
  onCreate: (input: {
    anchor: SelectionAnchor;
    color: HighlightColor;
  }) => Promise<void> | void;
  onUpdateColor: (id: string, color: HighlightColor) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [draftColor, setDraftColor] = useState<HighlightColor>(
    state.kind === "existing" ? (state.highlight.color ?? "yellow") : "yellow",
  );
  const [copied, setCopied] = useState(false);

  const layout =
    layoutProp ?? state.layout ?? detectTouchHighlightLayout();

  const selectedColor =
    state.kind === "existing" ? (state.highlight.color ?? "yellow") : draftColor;

  // Position popover via CSS custom properties so it always stays inside the viewport.
  // In docked (iOS / touch) mode, anchor to the visual viewport bottom so native
  // selection Copy/Look Up/Share controls and drag handles never overlap our bar.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }

    if (layout === "docked") {
      el.style.removeProperty("--hl-x");
      el.style.removeProperty("--hl-y");
      el.style.removeProperty("--hl-ty");

      const syncDockedOffset = () => {
        const vv = window.visualViewport;
        const offset = computeDockedBottomOffset({
          innerHeight: window.innerHeight,
          visualViewport: vv
            ? { offsetTop: vv.offsetTop, height: vv.height }
            : null,
        });
        el.style.setProperty("--hl-vv-bottom", `${offset}px`);
      };

      syncDockedOffset();
      const vv = window.visualViewport;
      vv?.addEventListener("resize", syncDockedOffset);
      vv?.addEventListener("scroll", syncDockedOffset);
      window.addEventListener("resize", syncDockedOffset);
      return () => {
        vv?.removeEventListener("resize", syncDockedOffset);
        vv?.removeEventListener("scroll", syncDockedOffset);
        window.removeEventListener("resize", syncDockedOffset);
      };
    }

    el.style.removeProperty("--hl-vv-bottom");
    const pos = computeFloatingPopoverPosition({
      anchorX: state.rect.x,
      anchorTop: state.rect.top,
      anchorBottom: state.rect.bottom,
      popoverWidth: el.offsetWidth || 260,
      popoverHeight: el.offsetHeight || 48,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });

    el.style.setProperty("--hl-x", `${pos.x}px`);
    el.style.setProperty("--hl-y", `${pos.y}px`);
    el.style.setProperty("--hl-ty", pos.translateY);
  }, [layout, state]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) {
        return;
      }
      if (
        target instanceof Element &&
        target.closest("mark[data-highlight-id]")
      ) {
        return;
      }
      // On touch selection (iOS/Android), touching outside may be dragging the
      // native selection handles or scrolling; let `selectionchange` dismiss when
      // the selection actually collapses, or close when tapping another control.
      if (state.kind === "selection" && event.pointerType === "touch") {
        return;
      }
      onClose();
    }
    function onDocumentClick(event: MouseEvent) {
      if (state.kind !== "selection" || layout !== "docked") {
        return;
      }
      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) {
        return;
      }
      if (
        target instanceof Element &&
        target.closest("button, a, input, select, textarea")
      ) {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("click", onDocumentClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [layout, onClose, state.kind]);

  const quote =
    state.kind === "existing" ? state.highlight.quote : state.anchor.quote;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(quote);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  const preserveSelection = (event: React.MouseEvent) => {
    if (state.kind === "selection") {
      event.preventDefault();
    }
  };

  return (
    <VStack
      ref={containerRef}
      role="dialog"
      aria-label={
        state.kind === "selection" ? "Highlight selection" : "Edit highlight"
      }
      data-layout={layout}
      gap={2}
      padding={2}
      className="highlight-popover w-max max-w-[min(22rem,calc(100vw-1.5rem))]"
    >
      <HStack gap={1.5} vAlign="center" hAlign="between" className="w-full">
        {state.kind === "selection" ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            label="Highlight"
            isLoading={busy}
            icon={<Highlighter className="size-3.5" strokeWidth={1.9} />}
            onMouseDown={preserveSelection}
            onClick={() =>
              void onCreate({
                anchor: state.anchor,
                color: selectedColor,
              })
            }
          />
        ) : null}

        <HStack gap={1.5} vAlign="center" className="px-1">
          {HIGHLIGHT_COLORS.map((swatch) => (
            <button
              key={swatch.value}
              type="button"
              className="queue-focus highlight-swatch"
              data-color={swatch.value}
              data-selected={selectedColor === swatch.value || undefined}
              aria-label={
                state.kind === "selection"
                  ? `Highlight in ${swatch.label.toLowerCase()}`
                  : `Change highlight color to ${swatch.label.toLowerCase()}`
              }
              aria-pressed={selectedColor === swatch.value}
              disabled={busy}
              onMouseDown={preserveSelection}
              onClick={() => {
                setDraftColor(swatch.value);
                if (state.kind === "selection") {
                  void onCreate({
                    anchor: state.anchor,
                    color: swatch.value,
                  });
                } else {
                  void onUpdateColor(state.highlight._id, swatch.value);
                }
              }}
            />
          ))}
        </HStack>

        <HStack gap={0.5} vAlign="center">
          <ChromeIconButton
            aria-label={copied ? "Copied quote" : "Copy quote"}
            onMouseDown={preserveSelection}
            onClick={() => void handleCopy()}
          >
            {copied ? (
              <Check className="size-3.5" strokeWidth={2} />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.8} />
            )}
          </ChromeIconButton>

          {state.kind === "existing" ? (
            <ChromeIconButton
              aria-label="Delete highlight"
              disabled={busy}
              onClick={() => void onDelete(state.highlight._id)}
            >
              <Trash2 className="size-3.5" strokeWidth={1.8} />
            </ChromeIconButton>
          ) : null}

          <ChromeIconButton aria-label="Close" onClick={onClose}>
            <X className="size-3.5" strokeWidth={1.8} />
          </ChromeIconButton>
        </HStack>
      </HStack>

      {error ? (
        <Text as="p" className="px-1.5 text-xs text-destructive" role="alert">
          {error}
        </Text>
      ) : null}
    </VStack>
  );
}

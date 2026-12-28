"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  HighlightPopoverState,
  PopoverAnchorRect,
} from "@/components/highlight-popover";
import {
  detectTouchHighlightLayout,
  resolveSelectionInTargets,
  type HighlightPopoverLayout,
  type HighlightTarget,
} from "@/lib/highlight-interaction";
import type { ArticleHighlight } from "@/lib/reader-api";

export type ManagedHighlightPopover = HighlightPopoverState & {
  targetKey: string;
  layout: HighlightPopoverLayout;
};

function rectFromRange(range: Range): PopoverAnchorRect | null {
  const primaryRect = range.getBoundingClientRect();
  const rect =
    primaryRect.width > 0 || primaryRect.height > 0
      ? primaryRect
      : range.getClientRects()[0];
  if (!rect) {
    return null;
  }
  return {
    x: rect.left + rect.width / 2,
    top: rect.top,
    bottom: rect.bottom,
  };
}

export function useHighlightInteraction({
  getTargets,
  findHighlightById,
  busy,
  resetKey,
}: {
  getTargets: () => ReadonlyArray<HighlightTarget>;
  findHighlightById: (
    id: string,
  ) => { targetKey: string; highlight: ArticleHighlight } | null;
  busy: boolean;
  resetKey: string;
}) {
  const [popover, setPopover] = useState<
    (ManagedHighlightPopover & { resetKey: string }) | null
  >(null);
  const getTargetsRef = useRef(getTargets);
  const busyRef = useRef(busy);
  const resetKeyRef = useRef(resetKey);
  const lastInputWasTouchRef = useRef(false);
  const popoverTouchLockRef = useRef(false);
  const lockReleaseTimerRef = useRef<number>(0);

  useEffect(() => {
    getTargetsRef.current = getTargets;
  }, [getTargets]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    resetKeyRef.current = resetKey;
    popoverTouchLockRef.current = false;
  }, [resetKey]);

  const closePopover = useCallback(() => {
    popoverTouchLockRef.current = false;
    window.clearTimeout(lockReleaseTimerRef.current);
    setPopover(null);
  }, []);

  // Keep open existing-highlight popover in sync with latest highlight data,
  // and ignore stale popover state if the viewed article or issue changed.
  const activePopover = useMemo<ManagedHighlightPopover | null>(() => {
    if (!popover || popover.resetKey !== resetKey) {
      return null;
    }
    if (popover.kind === "selection") {
      return popover;
    }
    const latest = findHighlightById(popover.highlight._id);
    if (!latest) {
      return null;
    }
    return {
      ...popover,
      targetKey: latest.targetKey,
      highlight: latest.highlight,
    };
  }, [popover, findHighlightById, resetKey]);

  useEffect(() => {
    let inspectTimer = 0;

    const releaseTouchLockSoon = () => {
      if (!popoverTouchLockRef.current) {
        return;
      }
      window.clearTimeout(lockReleaseTimerRef.current);
      lockReleaseTimerRef.current = window.setTimeout(() => {
        popoverTouchLockRef.current = false;
      }, 450);
    };

    const onPointerDownCapture = (event: PointerEvent) => {
      lastInputWasTouchRef.current = event.pointerType === "touch";
      if (
        event.target instanceof Element &&
        event.target.closest(".highlight-popover")
      ) {
        window.clearTimeout(lockReleaseTimerRef.current);
        popoverTouchLockRef.current = true;
      }
    };

    const onTouchStartCapture = (event: TouchEvent) => {
      lastInputWasTouchRef.current = true;
      if (
        event.target instanceof Element &&
        event.target.closest(".highlight-popover")
      ) {
        window.clearTimeout(lockReleaseTimerRef.current);
        popoverTouchLockRef.current = true;
      }
    };

    const inspectSelection = () => {
      if (popoverTouchLockRef.current || busyRef.current) {
        return;
      }
      const activeEl = document.activeElement;
      if (
        activeEl instanceof Element &&
        activeEl.closest(".highlight-popover")
      ) {
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        setPopover((current) =>
          current?.kind === "selection" ? null : current,
        );
        return;
      }

      const targets = getTargetsRef.current();
      if (targets.length === 0) {
        return;
      }

      const range = selection.getRangeAt(0);
      const matched = resolveSelectionInTargets(targets, range);
      if (!matched) {
        setPopover((current) =>
          current?.kind === "selection" ? null : current,
        );
        return;
      }

      const rect = rectFromRange(range);
      if (!rect) {
        return;
      }

      setPopover({
        kind: "selection",
        targetKey: matched.targetKey,
        anchor: matched.anchor,
        rect,
        layout: detectTouchHighlightLayout(lastInputWasTouchRef.current),
        resetKey: resetKeyRef.current,
      });
    };

    const scheduleInspect = () => {
      window.clearTimeout(inspectTimer);
      inspectTimer = window.setTimeout(inspectSelection, 120);
    };

    const onMouseUp = () => {
      window.clearTimeout(inspectTimer);
      inspectTimer = window.setTimeout(inspectSelection, 20);
    };

    const onTouchEnd = () => {
      releaseTouchLockSoon();
      scheduleInspect();
    };

    document.addEventListener("pointerdown", onPointerDownCapture, true);
    document.addEventListener("pointerup", releaseTouchLockSoon, true);
    document.addEventListener("pointercancel", releaseTouchLockSoon, true);
    document.addEventListener("touchstart", onTouchStartCapture, true);
    document.addEventListener("touchend", onTouchEnd, true);
    document.addEventListener("touchcancel", releaseTouchLockSoon, true);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("selectionchange", scheduleInspect);

    return () => {
      window.clearTimeout(inspectTimer);
      window.clearTimeout(lockReleaseTimerRef.current);
      document.removeEventListener("pointerdown", onPointerDownCapture, true);
      document.removeEventListener("pointerup", releaseTouchLockSoon, true);
      document.removeEventListener("pointercancel", releaseTouchLockSoon, true);
      document.removeEventListener("touchstart", onTouchStartCapture, true);
      document.removeEventListener("touchend", onTouchEnd, true);
      document.removeEventListener("touchcancel", releaseTouchLockSoon, true);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("selectionchange", scheduleInspect);
    };
  }, [resetKey]);

  const openMarkPopover = useCallback(
    (mark: Element) => {
      const id = mark.getAttribute("data-highlight-id");
      if (!id) {
        return;
      }
      const found = findHighlightById(id);
      if (!found) {
        return;
      }
      const rect = mark.getBoundingClientRect();
      setPopover({
        kind: "existing",
        targetKey: found.targetKey,
        highlight: found.highlight,
        rect: {
          x: rect.left + rect.width / 2,
          top: rect.top,
          bottom: rect.bottom,
        },
        layout: detectTouchHighlightLayout(lastInputWasTouchRef.current),
        resetKey: resetKeyRef.current,
      });
    },
    [findHighlightById],
  );

  const handleContainerClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const mark = target.closest("mark[data-highlight-id]");
      if (mark) {
        openMarkPopover(mark);
      }
    },
    [openMarkPopover],
  );

  const handleContainerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const mark = target.closest("mark[data-highlight-id]");
      if (mark) {
        event.preventDefault();
        openMarkPopover(mark);
      }
    },
    [openMarkPopover],
  );

  const popoverKey = activePopover
    ? activePopover.kind === "existing"
      ? `existing:${activePopover.highlight._id}`
      : `selection:${activePopover.targetKey}`
    : null;

  return {
    activePopover,
    popoverKey,
    closePopover,
    handleContainerClick,
    handleContainerKeyDown,
  };
}

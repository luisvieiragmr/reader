import {
  extractSelectionAnchor,
  type SelectionAnchor,
} from "@/lib/highlight-anchoring";

export type HighlightPopoverLayout = "floating" | "docked";

export type HighlightTarget = {
  key: string;
  element: HTMLElement;
};

export type TouchEnvironment = {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  coarsePointer: boolean;
  lastInputWasTouch?: boolean;
};

export type FloatingPositionInput = {
  anchorX: number;
  anchorTop: number;
  anchorBottom: number;
  popoverWidth: number;
  popoverHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  topInset?: number;
  margin?: number;
};

export type FloatingPositionResult = {
  x: number;
  y: number;
  translateY: "0%" | "-100%";
  placeBelow: boolean;
};

/**
 * Returns true on iOS/iPadOS and touch/coarse-pointer devices where native OS
 * text-selection controls (Copy / Look Up / Share) and drag handles occupy the
 * space directly around the selection. Docking the highlight bar at the bottom
 * avoids overlapping native iOS controls and puts actions in the thumb zone.
 */
export function isTouchHighlightEnvironment(env: TouchEnvironment): boolean {
  if (env.lastInputWasTouch || env.coarsePointer) {
    return true;
  }
  if (/iPad|iPhone|iPod/i.test(env.userAgent)) {
    return true;
  }
  // iPadOS 13+ desktop Safari reports Macintosh/MacIntel with multi-touch points.
  if (
    (/Mac/i.test(env.platform) || /Macintosh/i.test(env.userAgent)) &&
    env.maxTouchPoints > 1
  ) {
    return true;
  }
  return false;
}

export function detectTouchHighlightLayout(
  lastInputWasTouch = false,
): HighlightPopoverLayout {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return "floating";
  }
  const coarsePointer =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false;
  return isTouchHighlightEnvironment({
    userAgent: navigator.userAgent ?? "",
    platform: navigator.platform ?? "",
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    coarsePointer,
    lastInputWasTouch,
  })
    ? "docked"
    : "floating";
}

export function computeFloatingPopoverPosition(
  input: FloatingPositionInput,
): FloatingPositionResult {
  const margin = input.margin ?? 12;
  const topInset = input.topInset ?? 72;
  const halfWidth = input.popoverWidth / 2;
  const clampedX = Math.max(
    margin + halfWidth,
    Math.min(input.viewportWidth - margin - halfWidth, input.anchorX),
  );
  const spaceAbove = input.anchorTop - topInset;
  const placeBelow = spaceAbove < input.popoverHeight + 16;
  const y = placeBelow
    ? Math.min(
        input.viewportHeight - margin - input.popoverHeight,
        input.anchorBottom + 10,
      )
    : Math.max(topInset, input.anchorTop - 10);

  return {
    x: Math.round(clampedX),
    y: Math.round(y),
    translateY: placeBelow ? "0%" : "-100%",
    placeBelow,
  };
}

export function computeDockedBottomOffset(input: {
  innerHeight: number;
  visualViewport: { offsetTop: number; height: number } | null;
}): number {
  if (!input.visualViewport) {
    return 0;
  }
  return Math.max(
    0,
    Math.round(
      input.innerHeight -
        (input.visualViewport.offsetTop + input.visualViewport.height),
    ),
  );
}

export function resolveSelectionInTargets(
  targets: ReadonlyArray<HighlightTarget>,
  range: Range,
): { targetKey: string; anchor: SelectionAnchor } | null {
  for (const target of targets) {
    const anchor = extractSelectionAnchor(target.element, range);
    if (anchor) {
      return { targetKey: target.key, anchor };
    }
  }
  return null;
}

export function flashHighlightMark(
  root: ParentNode,
  highlightId: string,
): boolean {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(highlightId)
      : highlightId.replace(/"/g, '\\"');
  const marks = Array.from(
    root.querySelectorAll<HTMLElement>(`mark[data-highlight-id="${escaped}"]`),
  );
  const first = marks[0];
  if (!first) {
    return false;
  }
  first.scrollIntoView({ behavior: "smooth", block: "center" });
  for (const mark of marks) {
    mark.setAttribute("data-highlight-flash", "true");
  }
  window.setTimeout(() => {
    for (const mark of marks) {
      mark.removeAttribute("data-highlight-flash");
    }
  }, 1400);
  return true;
}

"use client";

import { useEffect, type ReactNode } from "react";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Minus, Plus, X } from "lucide-react";
import {
  MAX_READER_SIZE,
  MIN_READER_SIZE,
  useAppearance,
  type QueueThemeMode,
  type ReaderAlign,
  type ReaderFont,
  type ReaderMeasure,
} from "@/lib/appearance";
import { ChromeIconButton } from "./primitives";

export type ReaderPanelTab = {
  id: string;
  label: string;
  content: ReactNode;
};

export function AppearanceControls() {
  const {
    theme,
    setTheme,
    font,
    setFont,
    size,
    stepSize,
    measure,
    setMeasure,
    align,
    setAlign,
  } = useAppearance();

  return (
    <VStack gap={4} className="w-full">
      <VStack gap={1.5}>
        <Text color="secondary" className="text-xs font-medium">
          Typeface
        </Text>
        <SegmentedControl
          label="Typeface"
          size="sm"
          layout="fill"
          value={font}
          onChange={(value) => setFont(value as ReaderFont)}
        >
          <SegmentedControlItem value="sans" label="Sans" />
          <SegmentedControlItem value="serif" label="Serif" />
        </SegmentedControl>
      </VStack>

      <VStack gap={1.5}>
        <Text color="secondary" className="text-xs font-medium">
          Text size
        </Text>
        <HStack
          gap={2}
          hAlign="between"
          vAlign="center"
          padding={1}
          className="rounded-md border border-border bg-body"
        >
          <ChromeIconButton
            aria-label="Decrease font size"
            disabled={size <= MIN_READER_SIZE}
            onClick={() => stepSize(-1)}
            className="disabled:opacity-40"
          >
            <Minus className="size-3.5" strokeWidth={2} />
          </ChromeIconButton>
          <Text weight="medium" className="text-xs tabular-nums">
            {size} px
          </Text>
          <ChromeIconButton
            aria-label="Increase font size"
            disabled={size >= MAX_READER_SIZE}
            onClick={() => stepSize(1)}
            className="disabled:opacity-40"
          >
            <Plus className="size-3.5" strokeWidth={2} />
          </ChromeIconButton>
        </HStack>
      </VStack>

      <VStack gap={1.5}>
        <Text color="secondary" className="text-xs font-medium">
          Theme
        </Text>
        <SegmentedControl
          label="Theme"
          size="sm"
          layout="fill"
          value={theme}
          onChange={(value) => setTheme(value as QueueThemeMode)}
        >
          <SegmentedControlItem value="paper" label="Paper" />
          <SegmentedControlItem value="light" label="Light" />
          <SegmentedControlItem value="dark" label="Dark" />
        </SegmentedControl>
      </VStack>

      <VStack gap={1.5}>
        <Text color="secondary" className="text-xs font-medium">
          Measure
        </Text>
        <SegmentedControl
          label="Measure"
          size="sm"
          layout="fill"
          value={measure}
          onChange={(value) => setMeasure(value as ReaderMeasure)}
        >
          <SegmentedControlItem value="narrow" label="65ch" />
          <SegmentedControlItem value="wide" label="75ch" />
        </SegmentedControl>
      </VStack>

      <VStack gap={1.5}>
        <Text color="secondary" className="text-xs font-medium">
          Alignment
        </Text>
        <SegmentedControl
          label="Alignment"
          size="sm"
          layout="fill"
          value={align}
          onChange={(value) => setAlign(value as ReaderAlign)}
        >
          <SegmentedControlItem value="left" label="Left" />
          <SegmentedControlItem value="justify" label="Justify" />
        </SegmentedControl>
      </VStack>
    </VStack>
  );
}

export function ReaderSidePanel({
  isOpen,
  onClose,
  tabs,
  activeTab,
  onTabChange,
}: {
  isOpen: boolean;
  onClose: () => void;
  tabs: readonly ReaderPanelTab[];
  activeTab: string;
  onTabChange: (id: string) => void;
}) {
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const current = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  return (
    <>
      <button
        type="button"
        aria-label="Close reading panel"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-overlay/35"
      />
      <VStack
        as="aside"
        gap={4}
        padding={4}
        aria-label="Reading sidebar"
        className="fixed inset-y-0 right-0 z-40 w-72 max-w-full overflow-y-auto border-l border-border bg-muted shadow-lg"
      >
        <HStack gap={2} hAlign="between" vAlign="center" className="w-full">
          {tabs.length > 1 ? (
            <SegmentedControl
              label="Reading panel view"
              size="sm"
              value={current?.id ?? ""}
              onChange={onTabChange}
            >
              {tabs.map((tab) => (
                <SegmentedControlItem
                  key={tab.id}
                  value={tab.id}
                  label={tab.label}
                />
              ))}
            </SegmentedControl>
          ) : (
            <Text weight="semibold" className="text-sm">
              {current?.label ?? "Appearance"}
            </Text>
          )}
          <ChromeIconButton aria-label="Close sidebar" onClick={onClose}>
            <X className="size-4" strokeWidth={2} />
          </ChromeIconButton>
        </HStack>

        {current ? current.content : null}
      </VStack>
    </>
  );
}

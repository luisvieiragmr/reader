"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  MAX_READER_SIZE,
  MIN_READER_SIZE,
  THEME_LABELS,
  THEME_ORDER,
  type AppearanceState,
  type QueueThemeMode,
  type ReaderAlign,
  type ReaderFont,
  type ReaderMeasure,
} from "./appearance-config";

export {
  DEFAULT_APPEARANCE,
  MAX_READER_SIZE,
  MIN_READER_SIZE,
  THEME_LABELS,
  THEME_ORDER,
  type AppearanceState,
  type QueueThemeMode,
  type ReaderAlign,
  type ReaderFont,
  type ReaderMeasure,
};

function isThemeMode(value: unknown): value is QueueThemeMode {
  return value === "paper" || value === "light" || value === "dark";
}

function isReaderFont(value: unknown): value is ReaderFont {
  return value === "serif" || value === "sans";
}

function isReaderMeasure(value: unknown): value is ReaderMeasure {
  return value === "narrow" || value === "wide";
}

function isReaderAlign(value: unknown): value is ReaderAlign {
  return value === "left" || value === "justify";
}

function clampSize(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_APPEARANCE.size;
  }
  return Math.min(MAX_READER_SIZE, Math.max(MIN_READER_SIZE, Math.round(value)));
}

function readStoredAppearance(): AppearanceState {
  if (typeof window === "undefined") {
    return DEFAULT_APPEARANCE;
  }
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_APPEARANCE;
    }
    const parsed = JSON.parse(raw) as Partial<AppearanceState>;
    return {
      theme: isThemeMode(parsed.theme) ? parsed.theme : DEFAULT_APPEARANCE.theme,
      font: isReaderFont(parsed.font) ? parsed.font : DEFAULT_APPEARANCE.font,
      size: clampSize(parsed.size),
      measure: isReaderMeasure(parsed.measure)
        ? parsed.measure
        : DEFAULT_APPEARANCE.measure,
      align: isReaderAlign(parsed.align)
        ? parsed.align
        : DEFAULT_APPEARANCE.align,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

function applyAppearanceToDocument(state: AppearanceState) {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  root.dataset.queueTheme = state.theme;
  root.dataset.theme = state.theme === "dark" ? "dark" : "light";
  root.dataset.astryxTheme = state.theme === "paper" ? "queue-paper" : "queue";
  root.dataset.readerFont = state.font;
  root.dataset.readerMeasure = state.measure;
  root.dataset.readerAlign = state.align;
  root.style.setProperty("--reader-size", `${state.size}px`);
  root.classList.toggle("dark", state.theme === "dark");
}

type AppearanceContextValue = AppearanceState & {
  setTheme: (theme: QueueThemeMode) => void;
  cycleTheme: () => void;
  setFont: (font: ReaderFont) => void;
  setSize: (size: number) => void;
  stepSize: (delta: number) => void;
  setMeasure: (measure: ReaderMeasure) => void;
  setAlign: (align: ReaderAlign) => void;
};

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppearanceState>(DEFAULT_APPEARANCE);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = readStoredAppearance();
    setState(stored);
    applyAppearanceToDocument(stored);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    applyAppearanceToDocument(state);
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }, [state, hydrated]);

  const setTheme = useCallback((theme: QueueThemeMode) => {
    setState((prev) => ({ ...prev, theme }));
  }, []);

  const cycleTheme = useCallback(() => {
    setState((prev) => {
      const idx = THEME_ORDER.indexOf(prev.theme);
      const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
      return { ...prev, theme: next };
    });
  }, []);

  const setFont = useCallback((font: ReaderFont) => {
    setState((prev) => ({ ...prev, font }));
  }, []);

  const setSize = useCallback((size: number) => {
    setState((prev) => ({ ...prev, size: clampSize(size) }));
  }, []);

  const stepSize = useCallback((delta: number) => {
    setState((prev) => ({ ...prev, size: clampSize(prev.size + delta) }));
  }, []);

  const setMeasure = useCallback((measure: ReaderMeasure) => {
    setState((prev) => ({ ...prev, measure }));
  }, []);

  const setAlign = useCallback((align: ReaderAlign) => {
    setState((prev) => ({ ...prev, align }));
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      ...state,
      setTheme,
      cycleTheme,
      setFont,
      setSize,
      stepSize,
      setMeasure,
      setAlign,
    }),
    [state, setTheme, cycleTheme, setFont, setSize, stepSize, setMeasure, setAlign],
  );

  return (
    <AppearanceContext.Provider value={value}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) {
    throw new Error("useAppearance must be used inside AppearanceProvider.");
  }
  return ctx;
}

"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { VStack } from "@astryxdesign/core/Stack";
import {
  Bookmark,
  BookOpen,
  ChevronLeft,
  Home,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { AddUrlForm } from "@/components/add-url-form";
import { RheiumOrb } from "@/components/rheium-orb";
import { SearchPalette } from "@/components/chrome/search-palette";
import {
  ChromeCircleButton,
  ChromePill,
  ProgressHairline,
} from "@/components/chrome/primitives";
import { THEME_LABELS, useAppearance } from "@/lib/appearance";
import {
  shouldUseHistoryBack,
  type NavigationLike,
} from "@/lib/reader-navigation";
import { cn } from "cn";

export type ReaderMobileAction = {
  id: string;
  label: string;
  meta?: string;
  icon: ReactNode;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

export type AppChromeOverride = {
  leftExtras?: ReactNode;
  rightExtras?: ReactNode;
  mobileActions?: ReaderMobileAction[];
  showBottomNav?: boolean;
  minimalHeader?: boolean;
  hidden?: boolean;
};

type SlotState = {
  ownerId: string;
  override: AppChromeOverride;
} | null;

type ChromeSlotContextValue = {
  setSlot: (ownerId: string, override: AppChromeOverride) => void;
  clearSlot: (ownerId: string) => void;
};

type ProgressState = {
  ownerId: string;
  value: number | undefined;
} | null;

type ProgressSetterContextValue = {
  setProgress: (ownerId: string, value: number | undefined) => void;
  clearProgress: (ownerId: string) => void;
};

const ChromeSlotContext = createContext<ChromeSlotContextValue | null>(null);
const ProgressValueContext = createContext<number | undefined>(undefined);
const ProgressSetterContext = createContext<ProgressSetterContextValue | null>(
  null,
);

export function useAppChromeOverride(override: AppChromeOverride) {
  const ctx = useContext(ChromeSlotContext);
  const ownerId = useId();

  useEffect(() => {
    if (!ctx) {
      return;
    }
    ctx.setSlot(ownerId, override);
  }, [ctx, ownerId, override]);

  useEffect(() => {
    if (!ctx) {
      return;
    }
    return () => {
      ctx.clearSlot(ownerId);
    };
  }, [ctx, ownerId]);
}

export function useAppChromeProgress(progress: number | undefined) {
  const ctx = useContext(ProgressSetterContext);
  const ownerId = useId();

  useEffect(() => {
    if (!ctx) {
      return;
    }
    ctx.setProgress(ownerId, progress);
  }, [ctx, ownerId, progress]);

  useEffect(() => {
    if (!ctx) {
      return;
    }
    return () => {
      ctx.clearProgress(ownerId);
    };
  }, [ctx, ownerId]);
}

export function AppChromeHidden({ children }: { children: ReactNode }) {
  const override = useMemo<AppChromeOverride>(() => ({ hidden: true }), []);
  useAppChromeOverride(override);
  return <>{children}</>;
}

function ChromeProgressProvider({
  staticProgress,
  children,
}: {
  staticProgress?: number;
  children: ReactNode;
}) {
  const [progressState, setProgressState] = useState<ProgressState>(null);

  const setProgress = useCallback(
    (ownerId: string, value: number | undefined) => {
      setProgressState((current) => {
        if (current?.ownerId === ownerId && current.value === value) {
          return current;
        }
        return { ownerId, value };
      });
    },
    [],
  );

  const clearProgress = useCallback((ownerId: string) => {
    setProgressState((current) =>
      current?.ownerId === ownerId ? null : current,
    );
  }, []);

  const setterValue = useMemo(
    () => ({ setProgress, clearProgress }),
    [setProgress, clearProgress],
  );

  const effectiveProgress =
    typeof progressState?.value === "number"
      ? progressState.value
      : staticProgress;

  return (
    <ProgressSetterContext.Provider value={setterValue}>
      <ProgressValueContext.Provider value={effectiveProgress}>
        {children}
      </ProgressValueContext.Provider>
    </ProgressSetterContext.Provider>
  );
}

function ChromeProgressBar() {
  const progress = useContext(ProgressValueContext);
  if (typeof progress !== "number") {
    return null;
  }
  return (
    <VStack className="pointer-events-none fixed inset-x-0 top-0 z-30">
      <ProgressHairline value={progress} />
    </VStack>
  );
}

export function AppChrome({
  children,
  leftExtras: leftExtrasProp,
  rightExtras: rightExtrasProp,
  mobileActions: mobileActionsProp,
  progress: progressProp,
  showBottomNav: showBottomNavProp = true,
  minimalHeader: minimalHeaderProp = false,
}: {
  children: ReactNode;
  leftExtras?: ReactNode;
  rightExtras?: ReactNode;
  mobileActions?: ReaderMobileAction[];
  progress?: number;
  showBottomNav?: boolean;
  minimalHeader?: boolean;
}) {
  const pathname = usePathname();
  const { cycleTheme, theme } = useAppearance();
  const isReaderRoute = pathname.startsWith("/read/");
  const onHome = pathname === "/";
  const onMagazine = pathname.startsWith("/magazine");
  const onSaved =
    pathname === "/saved" || pathname.startsWith("/briefs") || isReaderRoute;
  const onSettings =
    pathname.startsWith("/settings") || pathname.startsWith("/extension");

  const [slot, setSlotState] = useState<SlotState>(null);
  const [composerOpenPath, setComposerOpenPath] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpenPath, setMoreOpenPath] = useState<string | null>(null);
  const [logoMorphTick, setLogoMorphTick] = useState(0);
  const composerOpen = composerOpenPath === pathname;
  const moreOpen = moreOpenPath === pathname;
  const moreRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuId = useId();
  const hasInAppHistoryRef = useRef(false);
  const lastPathnameRef = useRef(pathname);

  useEffect(() => {
    if (lastPathnameRef.current !== pathname) {
      hasInAppHistoryRef.current = true;
      lastPathnameRef.current = pathname;
    }
  }, [pathname]);

  const hasInAppHistory = useCallback(() => hasInAppHistoryRef.current, []);

  const setSlot = useCallback((ownerId: string, override: AppChromeOverride) => {
    setSlotState({ ownerId, override });
  }, []);

  const clearSlot = useCallback((ownerId: string) => {
    setSlotState((current) => (current?.ownerId === ownerId ? null : current));
  }, []);

  const slotContextValue = useMemo(
    () => ({ setSlot, clearSlot }),
    [setSlot, clearSlot],
  );

  const override = slot?.override;
  const hidden = override?.hidden ?? false;
  const minimalHeader = override?.minimalHeader ?? minimalHeaderProp;
  const showBottomNav = override?.showBottomNav ?? showBottomNavProp;
  const leftExtras =
    override?.leftExtras !== undefined
      ? override.leftExtras
      : leftExtrasProp ??
        (isReaderRoute ? (
          <ReaderBackButton hasInAppHistory={hasInAppHistory} />
        ) : null);
  const rightExtras =
    override?.rightExtras !== undefined
      ? override.rightExtras
      : rightExtrasProp;
  const mobileActions =
    override?.mobileActions !== undefined
      ? override.mobileActions
      : mobileActionsProp;

  useEffect(() => {
    if (hidden) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
        setComposerOpenPath(null);
        setMoreOpenPath(null);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hidden]);

  useEffect(() => {
    if (!moreOpen) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMoreOpenPath(null);
        moreBtnRef.current?.focus();
      }
    }
    function onPointer(event: PointerEvent) {
      if (!moreRef.current?.contains(event.target as Node)) {
        setMoreOpenPath(null);
      }
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [moreOpen]);

  const hasMobileMenu = Boolean(mobileActions?.length);

  return (
    <ChromeSlotContext.Provider value={slotContextValue}>
      <ChromeProgressProvider staticProgress={progressProp}>
        <VStack className="relative min-h-dvh bg-body text-primary">
          {!hidden ? <ChromeProgressBar /> : null}

          {!hidden ? (
            <header className="queue-header sticky top-0 z-20">
              <div className="mx-auto grid h-16 w-full max-w-[45rem] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-5 sm:px-6">
                <div className="flex min-w-0 items-center justify-start gap-2">
                  {leftExtras}
                  {!minimalHeader ? (
                    <ChromeCircleButton
                      aria-label="Search"
                      onClick={() => {
                        setPaletteOpen(true);
                        setComposerOpenPath(null);
                        setMoreOpenPath(null);
                      }}
                    >
                      <Search className="size-4" strokeWidth={1.85} />
                    </ChromeCircleButton>
                  ) : null}
                </div>

                {!minimalHeader ? (
                  <Link
                    href="/"
                    onClick={() => setLogoMorphTick((count) => count + 1)}
                    className="queue-focus inline-flex size-[44px] items-center justify-center rounded-full text-foreground"
                    aria-label="Home"
                  >
                    <RheiumOrb
                      size={42}
                      morphKey={`${pathname}:${logoMorphTick}`}
                    />
                  </Link>
                ) : (
                  <span aria-hidden="true" />
                )}

                <div className="flex items-center justify-end gap-2">
                  {rightExtras ? (
                    <div className="hidden items-center gap-2 md:flex">
                      {rightExtras}
                    </div>
                  ) : null}

                  {hasMobileMenu ? (
                    <div
                      className={cn("relative", rightExtras && "md:hidden")}
                      ref={moreRef}
                    >
                      <ChromeCircleButton
                        ref={moreBtnRef}
                        aria-label="More reader actions"
                        aria-expanded={moreOpen}
                        aria-controls={moreMenuId}
                        active={moreOpen}
                        onClick={() => {
                          setMoreOpenPath((current) =>
                            current === pathname ? null : pathname,
                          );
                          setComposerOpenPath(null);
                        }}
                      >
                        <MoreHorizontal className="size-4" strokeWidth={1.9} />
                      </ChromeCircleButton>
                      {moreOpen ? (
                        <VStack
                          id={moreMenuId}
                          role="menu"
                          gap={0.5}
                          padding={1.5}
                          className="queue-chrome-menu absolute right-0 top-11 z-30 w-56"
                        >
                          {mobileActions?.map((action) => (
                            <button
                              key={action.id}
                              type="button"
                              role="menuitem"
                              disabled={action.disabled}
                              data-active={action.active || undefined}
                              className="queue-focus flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
                              onClick={() => {
                                if (action.disabled) {
                                  return;
                                }
                                setMoreOpenPath(null);
                                action.onSelect();
                              }}
                            >
                              <span
                                className={cn(
                                  "inline-flex items-center gap-2.5",
                                  action.active
                                    ? "text-foreground"
                                    : "text-muted-foreground",
                                )}
                              >
                                {action.icon}
                                <span className="text-foreground">
                                  {action.label}
                                </span>
                              </span>
                              {action.meta ? (
                                <span className="text-[11px] text-muted-foreground">
                                  {action.meta}
                                </span>
                              ) : null}
                            </button>
                          ))}
                          <div
                            role="separator"
                            className="mx-1.5 my-1 h-px bg-border"
                          />
                          <button
                            type="button"
                            role="menuitem"
                            className="queue-focus flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted"
                            onClick={() => {
                              setMoreOpenPath(null);
                              cycleTheme();
                            }}
                          >
                            <span className="inline-flex items-center gap-2.5 text-muted-foreground">
                              <Sun className="size-3.5" strokeWidth={1.8} />
                              <span className="text-foreground">Theme</span>
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {THEME_LABELS[theme]}
                            </span>
                          </button>
                          {minimalHeader ? (
                            <button
                              type="button"
                              role="menuitem"
                              className="queue-focus flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted"
                              onClick={() => {
                                setMoreOpenPath(null);
                                setComposerOpenPath(pathname);
                              }}
                            >
                              <span className="inline-flex items-center gap-2.5 text-muted-foreground">
                                <Plus className="size-3.5" strokeWidth={1.9} />
                                <span className="text-foreground">
                                  Save a URL
                                </span>
                              </span>
                            </button>
                          ) : null}
                        </VStack>
                      ) : null}
                    </div>
                  ) : null}

                  <div
                    className={
                      minimalHeader ? "hidden" : "flex items-center gap-2"
                    }
                  >
                    <ChromeCircleButton
                      aria-label="Save a URL"
                      aria-expanded={composerOpen}
                      active={composerOpen}
                      onClick={() => {
                        setComposerOpenPath((current) =>
                          current === pathname ? null : pathname,
                        );
                        setMoreOpenPath(null);
                      }}
                    >
                      <Plus className="size-4" strokeWidth={1.9} />
                    </ChromeCircleButton>
                    <UserButton
                      appearance={{
                        elements: {
                          avatarBox:
                            "!size-[36px] shadow-[0_0_0_1px_var(--glass-ring),var(--chrome-shadow-sm)]",
                        },
                      }}
                    />
                  </div>
                </div>
              </div>

              {composerOpen ? (
                <VStack className="mx-auto w-full max-w-[45rem] px-5 pb-3 sm:px-6">
                  <AddUrlForm onCancel={() => setComposerOpenPath(null)} />
                </VStack>
              ) : null}
            </header>
          ) : null}

          <main className="flex min-h-0 flex-1 flex-col">{children}</main>

          {!hidden && showBottomNav ? (
            <nav
              className="queue-bottom-fade pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center px-4 pb-5 pt-10"
              aria-label="Primary"
            >
              <ChromePill elevation="lg" className="pointer-events-auto">
                <BottomTab
                  href="/"
                  label="Home"
                  active={onHome}
                  icon={
                    <Home
                      className="size-[18px]"
                      strokeWidth={1.8}
                      fill={onHome ? "currentColor" : "none"}
                    />
                  }
                />
                <BottomTab
                  href="/saved"
                  label="Saved"
                  active={onSaved}
                  icon={
                    <Bookmark
                      className="size-[18px]"
                      strokeWidth={1.8}
                      fill={onSaved ? "currentColor" : "none"}
                    />
                  }
                />
                <BottomTab
                  href="/magazine"
                  label="Magazine"
                  active={onMagazine}
                  icon={
                    <BookOpen
                      className="size-[18px]"
                      strokeWidth={1.8}
                      fill={onMagazine ? "currentColor" : "none"}
                    />
                  }
                />
                <BottomTab
                  href="/settings"
                  label="Settings"
                  active={onSettings}
                  icon={<Settings className="size-[18px]" strokeWidth={1.8} />}
                />
              </ChromePill>
            </nav>
          ) : null}

          {!hidden ? (
            <SearchPalette
              isOpen={paletteOpen}
              onOpenChange={setPaletteOpen}
              onRequestSaveUrl={() => {
                setPaletteOpen(false);
                setComposerOpenPath(pathname);
              }}
            />
          ) : null}
        </VStack>
      </ChromeProgressProvider>
    </ChromeSlotContext.Provider>
  );
}

function BottomTab({
  href,
  label,
  active,
  icon,
}: {
  href: string;
  label: string;
  active: boolean;
  icon: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className="queue-focus queue-chrome-tab"
      data-active={active || undefined}
    >
      {icon}
    </Link>
  );
}

export function ReaderBackButton({
  hasInAppHistory,
  fallbackHref = "/",
}: {
  hasInAppHistory?: () => boolean;
  fallbackHref?: string;
} = {}) {
  const router = useRouter();
  return (
    <ChromeCircleButton
      aria-label="Back"
      onClick={() => {
        const nav =
          "navigation" in window
            ? (window as Window & { navigation?: NavigationLike }).navigation
            : undefined;
        if (
          shouldUseHistoryBack({
            navigation: nav,
            hasInAppHistory: hasInAppHistory?.() ?? false,
            historyLength: window.history.length,
            referrer: document.referrer,
            currentOrigin: window.location.origin,
          })
        ) {
          router.back();
          return;
        }
        router.push(fallbackHref);
      }}
    >
      <ChevronLeft className="size-4" strokeWidth={1.9} aria-hidden="true" />
    </ChromeCircleButton>
  );
}

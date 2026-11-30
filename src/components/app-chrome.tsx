"use client";

import {
  useEffect,
  useId,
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
  Home,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { AddUrlForm } from "@/components/add-url-form";
import { SearchPalette } from "@/components/chrome/search-palette";
import {
  ChromeCircleButton,
  ChromeIconButton,
  ChromePill,
  ProgressHairline,
} from "@/components/chrome/primitives";
import { THEME_LABELS, useAppearance } from "@/lib/appearance";
import { cn } from "cn";

export type ReaderMobileAction = {
  id: string;
  label: string;
  meta?: string;
  icon: ReactNode;
  onSelect: () => void;
};

export function AppChrome({
  children,
  leftExtras,
  rightExtras,
  mobileActions,
  progress,
  showBottomNav = true,
}: {
  children: ReactNode;
  leftExtras?: ReactNode;
  rightExtras?: ReactNode;
  mobileActions?: ReaderMobileAction[];
  progress?: number;
  showBottomNav?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { cycleTheme, theme } = useAppearance();
  const onHome = pathname === "/" || pathname.startsWith("/read/");
  const onSaved = pathname === "/saved";
  const onSettings = pathname.startsWith("/settings");
  const [composerOpen, setComposerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const moreMenuId = useId();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
        setComposerOpen(false);
        setMoreOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!moreOpen) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMoreOpen(false);
        moreBtnRef.current?.focus();
      }
    }
    function onPointer(event: PointerEvent) {
      if (!moreRef.current?.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [moreOpen]);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  const hasMobileMenu = Boolean(mobileActions?.length);

  return (
    <main className="relative flex min-h-dvh flex-col bg-body text-primary">
      {typeof progress === "number" ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20">
          <ProgressHairline value={progress} />
        </div>
      ) : null}

      <header className="sticky top-0 z-10 bg-body/92 backdrop-blur-md">
        <div className="mx-auto grid h-14 w-full max-w-6xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 sm:h-[3.75rem] sm:px-6">
          <div className="flex min-w-0 items-center justify-start gap-1.5">
            {leftExtras}
            <button
              type="button"
              className="queue-focus queue-chrome-search"
              aria-label="Search"
              onClick={() => {
                setPaletteOpen(true);
                setComposerOpen(false);
                setMoreOpen(false);
              }}
            >
              <Search className="size-3.5 shrink-0" strokeWidth={1.8} />
              <span className="hidden sm:inline">Search</span>
              <kbd className="queue-chrome-search-kbd hidden sm:inline">
                ⌘K
              </kbd>
            </button>
          </div>

          <Link
            href="/"
            className="queue-focus inline-flex size-[34px] items-center justify-center font-serif text-[27px] font-semibold leading-none tracking-[-0.04em] text-foreground"
            aria-label="Queue home"
          >
            Q
          </Link>

          <div className="flex items-center justify-end gap-1.5">
            {rightExtras ? (
              <div className="hidden items-center gap-1.5 md:flex">{rightExtras}</div>
            ) : null}

            {hasMobileMenu ? (
              <div className="relative md:hidden" ref={moreRef}>
                <ChromeCircleButton
                  ref={moreBtnRef}
                  aria-label="More reader actions"
                  aria-expanded={moreOpen}
                  aria-controls={moreMenuId}
                  active={moreOpen}
                  onClick={() => {
                    setMoreOpen((open) => !open);
                    setComposerOpen(false);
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
                        className="queue-focus flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted"
                        onClick={() => {
                          setMoreOpen(false);
                          action.onSelect();
                        }}
                      >
                        <span className="inline-flex items-center gap-2.5 text-muted-foreground">
                          {action.icon}
                          <span className="text-foreground">{action.label}</span>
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
                      className="my-1 mx-1.5 h-px bg-border"
                    />
                    <button
                      type="button"
                      role="menuitem"
                      className="queue-focus flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted"
                      onClick={() => {
                        setMoreOpen(false);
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
                    <button
                      type="button"
                      role="menuitem"
                      className="queue-focus flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted"
                      onClick={() => {
                        setMoreOpen(false);
                        setComposerOpen(true);
                      }}
                    >
                      <span className="inline-flex items-center gap-2.5 text-muted-foreground">
                        <Plus className="size-3.5" strokeWidth={1.9} />
                        <span className="text-foreground">Save a URL</span>
                      </span>
                    </button>
                  </VStack>
                ) : null}
              </div>
            ) : null}

            <div className={cn(hasMobileMenu && "hidden md:contents")}>
              <ChromePill>
                <ChromeIconButton
                  aria-label={`Switch theme (current ${THEME_LABELS[theme]})`}
                  onClick={cycleTheme}
                >
                  <Sun className="size-3.5" strokeWidth={1.8} />
                </ChromeIconButton>
                <ChromeIconButton
                  aria-label="Save a URL"
                  aria-expanded={composerOpen}
                  active={composerOpen}
                  onClick={() => {
                    setComposerOpen((open) => !open);
                    setMoreOpen(false);
                  }}
                >
                  <Plus className="size-3.5" strokeWidth={1.9} />
                </ChromeIconButton>
              </ChromePill>
            </div>

            <UserButton
              appearance={{
                elements: {
                  avatarBox:
                    "!size-[34px] border-2 border-[var(--pill)] shadow-[var(--chrome-shadow-sm)]",
                },
              }}
            />
          </div>
        </div>

        {composerOpen ? (
          <div className="mx-auto w-full max-w-3xl px-4 pb-3 sm:px-6">
            <AddUrlForm onCancel={() => setComposerOpen(false)} />
          </div>
        ) : null}
      </header>

      <div className="flex min-h-0 flex-1 flex-col">{children}</div>

      {showBottomNav ? (
        <nav
          className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-3 md:bottom-5"
          aria-label="Primary"
        >
          <ChromePill elevation="lg" className="pointer-events-auto">
            <BottomTab
              href="/"
              label="Home"
              active={onHome}
              icon={
                <Home
                  className="size-[19px] sm:size-[17px]"
                  strokeWidth={1.75}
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
                  className="size-[19px] sm:size-[17px]"
                  strokeWidth={1.75}
                  fill={onSaved ? "currentColor" : "none"}
                />
              }
            />
            <BottomTab
              href="/settings"
              label="Settings"
              active={onSettings}
              icon={
                <Settings
                  className="size-[19px] sm:size-[17px]"
                  strokeWidth={1.75}
                />
              }
            />
          </ChromePill>
        </nav>
      ) : null}

      <SearchPalette
        isOpen={paletteOpen}
        onOpenChange={setPaletteOpen}
        onRequestSaveUrl={() => {
          setPaletteOpen(false);
          setComposerOpen(true);
        }}
      />
    </main>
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
      <span className="hidden sm:inline">{label}</span>
    </Link>
  );
}

export function ReaderBackButton() {
  const router = useRouter();
  return (
    <ChromeCircleButton
      aria-label="Back"
      onClick={() => {
        if (window.history.length > 1) {
          router.back();
          return;
        }
        router.push("/");
      }}
    >
      <svg
        className="size-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m15 18-6-6 6-6" />
      </svg>
    </ChromeCircleButton>
  );
}

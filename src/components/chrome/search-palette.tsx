"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CommandPalette } from "@astryxdesign/core/CommandPalette";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { SearchSource, SearchableItem } from "@astryxdesign/core/Typeahead/utils";
import {
  Bookmark,
  FileText,
  Highlighter,
  Home,
  Palette,
  Plus,
  Settings,
  Sparkles,
} from "lucide-react";
import {
  THEME_LABELS,
  THEME_ORDER,
  useAppearance,
  type QueueThemeMode,
} from "@/lib/appearance";
import {
  readerApi,
  type ArticleSummary,
  type FindSummary,
} from "@/lib/reader-api";
import { cleanDisplayText, hostOf } from "../../../shared/text-clean";

type PaletteAction =
  | { kind: "navigate"; href: string }
  | { kind: "external"; href: string }
  | { kind: "save-url" }
  | { kind: "theme"; theme: QueueThemeMode };

type PaletteItemData = {
  group: string;
  subtitle?: string;
  icon:
    | "home"
    | "saved"
    | "highlights"
    | "settings"
    | "chat"
    | "plus"
    | "theme"
    | "article";
  keywords?: string;
  action: PaletteAction;
};

type PaletteItem = SearchableItem<PaletteItemData>;

function PaletteIcon({ kind }: { kind: PaletteItemData["icon"] }) {
  const cls = "size-4 shrink-0 text-foreground";
  switch (kind) {
    case "home":
      return <Home className={cls} strokeWidth={1.75} />;
    case "saved":
      return <Bookmark className={cls} strokeWidth={1.75} />;
    case "highlights":
      return <Highlighter className={cls} strokeWidth={1.75} />;
    case "settings":
      return <Settings className={cls} strokeWidth={1.75} />;
    case "chat":
      return <Sparkles className={cls} strokeWidth={1.75} />;
    case "plus":
      return <Plus className={cls} strokeWidth={1.75} />;
    case "theme":
      return <Palette className={cls} strokeWidth={1.75} />;
    case "article":
      return <FileText className={cls} strokeWidth={1.75} />;
  }
}

export function SearchPalette({
  isOpen,
  onOpenChange,
  onRequestSaveUrl,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestSaveUrl: () => void;
}) {
  const router = useRouter();
  const { theme, setTheme } = useAppearance();
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [finds, setFinds] = useState<FindSummary[]>([]);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (!isOpen || loadedRef.current) {
      return;
    }
    loadedRef.current = true;
    void Promise.allSettled([
      readerApi<ArticleSummary[]>("/api/articles"),
      readerApi<FindSummary[]>("/api/finds"),
    ]).then(([articlesResult, findsResult]) => {
      if (articlesResult.status === "fulfilled") {
        setArticles(articlesResult.value);
      }
      if (findsResult.status === "fulfilled") {
        setFinds(findsResult.value);
      }
    });
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const quick: PaletteItem[] = [
      {
        id: "action:chat",
        label: "Ask Queue",
        auxiliaryData: {
          group: "Quick actions",
          subtitle: "Search or update what you read via chat",
          icon: "chat",
          keywords: "ask chat ai search queue",
          action: { kind: "navigate", href: "/chat" },
        },
      },
      {
        id: "action:save-url",
        label: "Save a URL",
        auxiliaryData: {
          group: "Quick actions",
          subtitle: "Paste an article link into your queue",
          icon: "plus",
          keywords: "add save link paste url",
          action: { kind: "save-url" },
        },
      },
      {
        id: "nav:home",
        label: "Home",
        auxiliaryData: {
          group: "Navigate",
          icon: "home",
          keywords: "home highlights for you",
          action: { kind: "navigate", href: "/" },
        },
      },
      {
        id: "nav:saved",
        label: "Saved",
        auxiliaryData: {
          group: "Navigate",
          icon: "saved",
          keywords: "saved queue bookmarks library",
          action: { kind: "navigate", href: "/saved" },
        },
      },
      {
        id: "nav:highlights",
        label: "Highlights",
        auxiliaryData: {
          group: "Navigate",
          icon: "highlights",
          keywords: "highlights quotes passages saved",
          action: { kind: "navigate", href: "/saved?tab=highlights" },
        },
      },
      {
        id: "nav:settings",
        label: "Settings",
        auxiliaryData: {
          group: "Navigate",
          icon: "settings",
          keywords: "settings sources topics preferences",
          action: { kind: "navigate", href: "/settings" },
        },
      },
    ];

    const themeItems: PaletteItem[] = THEME_ORDER.map((mode) => ({
      id: `theme:${mode}`,
      label: `Theme: ${THEME_LABELS[mode]}`,
      auxiliaryData: {
        group: "Appearance",
        subtitle: theme === mode ? "Active" : undefined,
        icon: "theme",
        keywords: `theme color appearance ${mode} ${THEME_LABELS[mode].toLowerCase()}`,
        action: { kind: "theme", theme: mode },
      },
    }));

    const seenUrls = new Set<string>();
    const articleItems: PaletteItem[] = articles.map((article) => {
      seenUrls.add(article.url);
      const title = cleanDisplayText(article.title);
      const source = cleanDisplayText(
        article.author || article.source || hostOf(article.url) || "",
      );
      return {
        id: `article:${article._id}`,
        label: title,
        auxiliaryData: {
          group: "Saved articles",
          subtitle: source || undefined,
          icon: "article",
          keywords: `${title} ${source} ${article.url}`.toLowerCase(),
          action: { kind: "navigate", href: `/read/${article._id}` },
        },
      };
    });

    const findItems: PaletteItem[] = finds
      .filter((find) => !seenUrls.has(find.url))
      .map((find) => {
        const title = cleanDisplayText(find.title);
        return {
          id: `find:${find._id}`,
          label: title,
          auxiliaryData: {
            group: "For you",
            subtitle: find.host,
            icon: "article",
            keywords: `${title} ${find.host} ${find.url}`.toLowerCase(),
            action: find.articleId
              ? { kind: "navigate", href: `/read/${find.articleId}` }
              : { kind: "external", href: find.url },
          },
        };
      });

    return [...quick, ...articleItems, ...findItems, ...themeItems];
  }, [articles, finds, theme]);

  const itemMap = useMemo(() => {
    const map = new Map<string, PaletteItem>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const searchSource = useMemo<SearchSource<PaletteItem>>(
    () => ({
      bootstrap: () => items.slice(0, 12),
      search: (query: string) => {
        const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (terms.length === 0) {
          return items.slice(0, 12);
        }
        return items.filter((item) => {
          const haystack = `${item.label} ${item.auxiliaryData?.subtitle ?? ""} ${item.auxiliaryData?.keywords ?? ""}`.toLowerCase();
          return terms.every((term) => haystack.includes(term));
        });
      },
    }),
    [items],
  );

  const handleSelect = useCallback(
    (selectedId: string) => {
      const item = itemMap.get(selectedId);
      const action = item?.auxiliaryData?.action;
      if (!action) {
        return;
      }
      if (action.kind === "navigate") {
        router.push(action.href);
      } else if (action.kind === "external") {
        window.open(action.href, "_blank", "noopener,noreferrer");
      } else if (action.kind === "save-url") {
        onRequestSaveUrl();
      } else if (action.kind === "theme") {
        setTheme(action.theme);
      }
    },
    [itemMap, router, onRequestSaveUrl, setTheme],
  );

  return (
    <CommandPalette
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      searchSource={searchSource}
      value=""
      onValueChange={handleSelect}
      label="Search Queue"
      emptySearchText="No matching articles or commands"
      className="queue-search-panel"
      renderItem={(item) => (
        <HStack gap={3} vAlign="center" className="min-w-0 w-full py-0.5">
          {item.auxiliaryData ? (
            <PaletteIcon kind={item.auxiliaryData.icon} />
          ) : null}
          <VStack gap={0} className="min-w-0 flex-1">
            <Text
              maxLines={1}
              hasTruncateTooltip={false}
              className="text-sm font-medium text-foreground"
            >
              {item.label}
            </Text>
            {item.auxiliaryData?.subtitle ? (
              <Text
                maxLines={1}
                hasTruncateTooltip={false}
                className="text-[12.5px] text-foreground"
              >
                {item.auxiliaryData.subtitle}
              </Text>
            ) : null}
          </VStack>
        </HStack>
      )}
    />
  );
}

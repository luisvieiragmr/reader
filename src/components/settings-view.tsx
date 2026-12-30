"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Link } from "@astryxdesign/core/Link";
import { Heading } from "@astryxdesign/core/Heading";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { useRouter } from "next/navigation";
import {
  disconnectXAction,
  muteLearnedInterestAction,
  pinLearnedInterestAction,
  savePreferencesAction,
  setDevBackgroundCronEnabledAction,
  setDevMagazineCronEnabledAction,
  setXSyncEnabledAction,
  syncXBookmarksAction,
  unmuteLearnedInterestAction,
} from "@/app/actions";
import { PageFrame } from "@/components/chrome/primitives";
import { useAppearance, type QueueThemeMode } from "@/lib/appearance";
import type {
  DevCronControl,
  DevMagazineCronControl,
  LearnedInterest,
  LearnedInterestsSnapshot,
  Preferences,
  XConnectionStatus,
} from "@/lib/reader-api";
import {
  MAX_SOURCES,
  MAX_TOPICS,
  normalizeSourceUrl,
  normalizeTopics,
  type SourceKind,
  type SourceLink,
} from "../../shared/settings";
import { formatShortDateUtc } from "../../shared/text-clean";

type Draft = {
  topics: string[];
  topicDraft: string;
  sources: SourceLink[];
  urlDraft: string;
  enabled: boolean;
  briefsEnabled: boolean;
  autoLearnEnabled: boolean;
};

function sourceKindLabel(kind: SourceKind): string {
  switch (kind) {
    case "feed":
      return "Feed";
    case "publication":
      return "Blog";
    case "aggregator":
      return "Aggregator";
  }
}

function sourceHealthSummary(source: SourceLink): string | null {
  const parts: string[] = [];
  const checked = formatShortDateUtc(source.lastFetchedAt);
  if (checked) {
    parts.push(`Checked ${checked}`);
  }
  if (source.itemCount !== undefined) {
    parts.push(`${source.itemCount} ${source.itemCount === 1 ? "item" : "items"}`);
  }
  if (source.feedUrl && source.kind !== "feed") {
    parts.push("Feed detected");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function draftFromServer(settings: {
  topics: string[];
  sources: SourceLink[];
  enabled: boolean;
  briefsEnabled: boolean;
  autoLearnEnabled: boolean;
}): Draft {
  return {
    topics: settings.topics,
    topicDraft: "",
    sources: settings.sources,
    urlDraft: "",
    enabled: settings.enabled,
    briefsEnabled: settings.briefsEnabled,
    autoLearnEnabled: settings.autoLearnEnabled,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  if (
    a.enabled !== b.enabled ||
    a.briefsEnabled !== b.briefsEnabled ||
    a.autoLearnEnabled !== b.autoLearnEnabled
  ) {
    return false;
  }
  if (a.topicDraft.trim() !== "" || a.urlDraft.trim() !== "") {
    return false;
  }
  if (a.topics.length !== b.topics.length) {
    return false;
  }
  for (let i = 0; i < a.topics.length; i += 1) {
    if (a.topics[i] !== b.topics[i]) {
      return false;
    }
  }
  if (a.sources.length !== b.sources.length) {
    return false;
  }
  for (let i = 0; i < a.sources.length; i += 1) {
    if (a.sources[i].url !== b.sources[i].url) {
      return false;
    }
  }
  return true;
}

function addTopics(draft: Draft, raw: string): { draft: Draft; error: string | null } {
  const parsed = normalizeTopics([...draft.topics, raw]);
  if (!parsed.ok) {
    return { draft, error: parsed.error };
  }
  return {
    draft: { ...draft, topics: parsed.topics, topicDraft: "" },
    error: null,
  };
}

function addLink(draft: Draft, raw: string): { draft: Draft; error: string | null } {
  const parsed = normalizeSourceUrl(raw);
  if (!parsed.ok) {
    return { draft, error: parsed.error };
  }
  if (draft.sources.some((source) => source.url === parsed.source.url)) {
    return { draft: { ...draft, urlDraft: "" }, error: null };
  }
  if (draft.sources.length >= MAX_SOURCES) {
    return { draft, error: `Add at most ${MAX_SOURCES} sources.` };
  }
  return {
    draft: {
      ...draft,
      sources: [...draft.sources, parsed.source],
      urlDraft: "",
    },
    error: null,
  };
}

function SettingsForm({
  initial,
  initialLearned,
}: {
  initial: Draft;
  initialLearned: LearnedInterestsSnapshot | null;
}) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [learned, setLearned] = useState<LearnedInterestsSnapshot>(
    initialLearned ?? {
      topics: [],
      sources: [],
      suggestedTopics: [],
      suggestedSources: [],
      muted: [],
    },
  );
  const [busyLearnedId, setBusyLearnedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);

  const isDirty = !sameDraft(draft, baseline);

  function commitTopic() {
    if (!draft.topicDraft.trim()) {
      return true;
    }
    const next = addTopics(draft, draft.topicDraft);
    setDraft(next.draft);
    setError(next.error);
    if (!next.error) {
      setSaved(false);
    }
    return next.error === null;
  }

  function commitLink() {
    if (!draft.urlDraft.trim()) {
      return true;
    }
    const next = addLink(draft, draft.urlDraft);
    setDraft(next.draft);
    setError(next.error);
    if (!next.error) {
      setSaved(false);
    }
    return next.error === null;
  }

  function onTopicKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" && event.key !== ",") {
      return;
    }
    event.preventDefault();
    commitTopic();
  }

  function onLinkKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    commitLink();
  }

  function onDiscard() {
    setDraft(baseline);
    setError(null);
    setSaved(false);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    let next = draft;
    if (next.topicDraft.trim()) {
      const added = addTopics(next, next.topicDraft);
      if (added.error) {
        setError(added.error);
        return;
      }
      next = added.draft;
    }
    if (next.urlDraft.trim()) {
      const added = addLink(next, next.urlDraft);
      if (added.error) {
        setError(added.error);
        return;
      }
      next = added.draft;
    }
    setDraft(next);
    setError(null);
    setPending(true);
    try {
      const result = await savePreferencesAction({
        topics: next.topics,
        enabled: next.enabled,
        briefsEnabled: next.briefsEnabled,
        autoLearnEnabled: next.autoLearnEnabled,
        urls: next.sources.map((source) => source.url),
      });
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const nextBaseline = draftFromServer(result.preferences);
      setBaseline(nextBaseline);
      setDraft(nextBaseline);
      setSaved(true);
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save settings.",
      );
    } finally {
      setPending(false);
    }
  }

  async function onPinLearned(item: LearnedInterest) {
    setError(null);
    setBusyLearnedId(item._id);
    try {
      const result = await pinLearnedInterestAction(item._id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setLearned((prev) => ({
        ...prev,
        topics: prev.topics.filter((entry) => entry._id !== item._id),
        sources: prev.sources.filter((entry) => entry._id !== item._id),
        suggestedTopics: prev.suggestedTopics.filter((entry) => entry._id !== item._id),
        suggestedSources: prev.suggestedSources.filter((entry) => entry._id !== item._id),
      }));
      if (item.kind === "topic") {
        const added = addTopics(draft, item.label);
        if (!added.error) {
          setDraft(added.draft);
          setBaseline((prev) => ({ ...prev, topics: added.draft.topics }));
        }
      } else {
        const added = addLink(draft, item.sourceUrl ?? `https://${item.key}/`);
        if (!added.error) {
          setDraft(added.draft);
          setBaseline((prev) => ({ ...prev, sources: added.draft.sources }));
        }
      }
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not pin interest.",
      );
    } finally {
      setBusyLearnedId(null);
    }
  }

  async function onMuteLearned(item: LearnedInterest) {
    setError(null);
    setBusyLearnedId(item._id);
    try {
      const result = await muteLearnedInterestAction(item._id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setLearned((prev) => ({
        topics: prev.topics.filter((entry) => entry._id !== item._id),
        sources: prev.sources.filter((entry) => entry._id !== item._id),
        suggestedTopics: prev.suggestedTopics.filter((entry) => entry._id !== item._id),
        suggestedSources: prev.suggestedSources.filter((entry) => entry._id !== item._id),
        muted: [
          { ...item, status: "muted" },
          ...prev.muted.filter((entry) => entry._id !== item._id),
        ],
      }));
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not mute interest.",
      );
    } finally {
      setBusyLearnedId(null);
    }
  }

  async function onUnmuteLearned(item: LearnedInterest) {
    setError(null);
    setBusyLearnedId(item._id);
    try {
      const result = await unmuteLearnedInterestAction(item._id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setLearned((prev) => ({
        ...prev,
        muted: prev.muted.filter((entry) => entry._id !== item._id),
      }));
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not restore interest.",
      );
    } finally {
      setBusyLearnedId(null);
    }
  }

  return (
    <form onSubmit={onSubmit} className="w-full">
      <VStack gap={8} className="md:gap-10">
        <VStack as="section" gap={3} aria-labelledby="sources-heading">
          <VStack gap={1}>
            <HStack gap={2} hAlign="between" vAlign="center">
              <Heading
                level={2}
                id="sources-heading"
                className="text-2xl font-semibold tracking-tight"
              >
                Sources
              </Heading>
              <Text type="supporting">
                {draft.sources.length}/{MAX_SOURCES}
              </Text>
            </HStack>
          <Text as="p" color="secondary" className="text-sm md:text-base">
            Websites and feeds to pull new articles from.
          </Text>
        </VStack>
        <HStack gap={2} vAlign="center" className="w-full">
          <StackItem size="fill">
            <TextInput
              label="Add a source URL"
              isLabelHidden
              autoComplete="url"
              value={draft.urlDraft}
              onChange={(value) => {
                setDraft({ ...draft, urlDraft: value });
                setSaved(false);
              }}
              onKeyDown={onLinkKeyDown}
              placeholder="https://news.ycombinator.com/"
              width="100%"
            />
          </StackItem>
          <StackItem size="static">
            <Button
              type="button"
              label="Add source"
              variant="secondary"
              onClick={commitLink}
              isDisabled={!draft.urlDraft.trim()}
            >
              Add
            </Button>
          </StackItem>
        </HStack>
        {draft.sources.length > 0 ? (
          <VStack as="ul" gap={0}>
            {draft.sources.map((source) => {
              const healthSummary = source.lastError
                ? null
                : sourceHealthSummary(source);
              return (
                <HStack
                  as="li"
                  key={source.url}
                  gap={3}
                  hAlign="between"
                  vAlign="center"
                  paddingBlock={3}
                  className="border-b border-border last:border-b-0"
                >
                  <VStack gap={1} className="min-w-0 flex-1">
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text
                        maxLines={1}
                        hasTruncateTooltip={false}
                        weight="medium"
                      >
                        {source.host}
                      </Text>
                      {source.kind ? (
                        <Token
                          label={sourceKindLabel(source.kind)}
                          size="sm"
                          color="gray"
                        />
                      ) : null}
                    </HStack>
                    <Text
                      type="supporting"
                      maxLines={1}
                      hasTruncateTooltip={false}
                    >
                      {source.url}
                    </Text>
                    {source.lastError ? (
                      <HStack gap={1.5} vAlign="center">
                        <StatusDot variant="warning" label="Source issue" />
                        <Text
                          type="supporting"
                          maxLines={1}
                          hasTruncateTooltip={false}
                        >
                          {source.lastError}
                        </Text>
                      </HStack>
                    ) : healthSummary ? (
                      <Text
                        type="supporting"
                        maxLines={1}
                        hasTruncateTooltip={false}
                      >
                        {healthSummary}
                      </Text>
                    ) : null}
                  </VStack>
                  <StackItem size="static">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      label={`Remove ${source.host}`}
                      onClick={() => {
                        setDraft({
                          ...draft,
                          sources: draft.sources.filter(
                            (item) => item.url !== source.url,
                          ),
                        });
                        setSaved(false);
                      }}
                    >
                      Remove
                    </Button>
                  </StackItem>
                </HStack>
              );
            })}
          </VStack>
        ) : null}
        {draft.autoLearnEnabled && learned.sources.length > 0 ? (
          <VStack gap={2} paddingBlockStart={2}>
            <Text type="supporting">
              Learned from your reading — fades automatically if you stop reading them.
            </Text>
            <VStack as="ul" gap={0}>
              {learned.sources.map((item) => (
                <HStack
                  as="li"
                  key={item._id}
                  gap={3}
                  hAlign="between"
                  vAlign="center"
                  paddingBlock={2}
                  className="border-b border-border last:border-b-0"
                >
                  <HStack gap={2} vAlign="center" wrap="wrap" className="min-w-0 flex-1">
                    <Text maxLines={1} hasTruncateTooltip={false} weight="medium">
                      {item.label}
                    </Text>
                    <Token label="Learned" size="sm" color="gray" />
                    <Text type="supporting">
                      {item.evidenceCount} articles · {item.distinctDays}d
                    </Text>
                  </HStack>
                  <HStack gap={1} vAlign="center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      label={`Pin ${item.label}`}
                      isDisabled={busyLearnedId === item._id}
                      onClick={() => onPinLearned(item)}
                    >
                      Keep
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      label={`Mute ${item.label}`}
                      isDisabled={busyLearnedId === item._id}
                      onClick={() => onMuteLearned(item)}
                    >
                      Mute
                    </Button>
                  </HStack>
                </HStack>
              ))}
            </VStack>
          </VStack>
        ) : null}
        {draft.autoLearnEnabled && learned.suggestedSources.length > 0 ? (
          <VStack gap={2} paddingBlockStart={2}>
            <Text type="supporting">
              Adjacent publications with verified feeds — keep to follow, or mute to hide.
            </Text>
            <VStack gap={0} className="w-full border-t border-border">
              {learned.suggestedSources.map((item) => (
                <HStack
                  key={item._id}
                  gap={2}
                  hAlign="between"
                  vAlign="center"
                  paddingBlock={2}
                  className="border-b border-border last:border-b-0"
                >
                  <HStack gap={2} vAlign="center" wrap="wrap" className="min-w-0 flex-1">
                    <Text maxLines={1} hasTruncateTooltip={false} weight="medium">
                      {item.label}
                    </Text>
                    <Token label="Adjacent" size="sm" color="gray" />
                    {item.rationale ? (
                      <Text type="supporting">{item.rationale}</Text>
                    ) : null}
                  </HStack>
                  <HStack gap={1} vAlign="center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      label={`Keep ${item.label}`}
                      isDisabled={busyLearnedId === item._id}
                      onClick={() => onPinLearned(item)}
                    >
                      Keep
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      label={`Mute ${item.label}`}
                      isDisabled={busyLearnedId === item._id}
                      onClick={() => onMuteLearned(item)}
                    >
                      Mute
                    </Button>
                  </HStack>
                </HStack>
              ))}
            </VStack>
          </VStack>
        ) : null}
      </VStack>

      <VStack as="section" gap={3} aria-labelledby="topics-heading">
        <VStack gap={1}>
          <HStack gap={2} hAlign="between" vAlign="center">
            <Heading
              level={2}
              id="topics-heading"
              className="text-2xl font-semibold tracking-tight"
            >
              Topics
            </Heading>
            <Text type="supporting">
              {draft.topics.length}/{MAX_TOPICS}
            </Text>
          </HStack>
          <Text as="p" color="secondary" className="text-sm md:text-base">
            Subjects to look for across your sources.
          </Text>
        </VStack>
        <HStack gap={2} vAlign="center" className="w-full">
          <StackItem size="fill">
            <TextInput
              label="Add a topic"
              isLabelHidden
              value={draft.topicDraft}
              onChange={(value) => {
                setDraft({ ...draft, topicDraft: value });
                setSaved(false);
              }}
              onKeyDown={onTopicKeyDown}
              placeholder="AI, TypeScript, games"
              width="100%"
            />
          </StackItem>
          <StackItem size="static">
            <Button
              type="button"
              label="Add topic"
              variant="secondary"
              onClick={commitTopic}
              isDisabled={!draft.topicDraft.trim()}
            >
              Add
            </Button>
          </StackItem>
        </HStack>
        {draft.topics.length > 0 ? (
          <HStack as="ul" gap={2} wrap="wrap">
            {draft.topics.map((topic) => (
              <VStack as="li" key={topic}>
                <Token
                  label={topic}
                  onRemove={() => {
                    setDraft({
                      ...draft,
                      topics: draft.topics.filter((item) => item !== topic),
                    });
                    setSaved(false);
                  }}
                />
              </VStack>
            ))}
          </HStack>
        ) : null}
        {draft.autoLearnEnabled && learned.topics.length > 0 ? (
          <VStack gap={2} paddingBlockStart={2}>
            <Text type="supporting">
              Learned from your reading — click to keep permanently, or remove to mute.
            </Text>
            <HStack as="ul" gap={2} wrap="wrap">
              {learned.topics.map((item) => (
                <VStack as="li" key={item._id}>
                  <Token
                    label={item.label}
                    color="gray"
                    isDisabled={busyLearnedId === item._id}
                    onClick={() => onPinLearned(item)}
                    onRemove={() => onMuteLearned(item)}
                  />
                </VStack>
              ))}
            </HStack>
          </VStack>
        ) : null}
        {draft.autoLearnEnabled && learned.suggestedTopics.length > 0 ? (
          <VStack gap={2} paddingBlockStart={2}>
            <Text type="supporting">
              Adjacent topics to expand your reading — click to add, or remove to mute.
            </Text>
            <HStack as="ul" gap={2} wrap="wrap">
              {learned.suggestedTopics.map((item) => (
                <VStack as="li" key={item._id}>
                  <Token
                    label={item.label}
                    color="gray"
                    isDisabled={busyLearnedId === item._id}
                    onClick={() => onPinLearned(item)}
                    onRemove={() => onMuteLearned(item)}
                  />
                </VStack>
              ))}
            </HStack>
          </VStack>
        ) : null}
        {learned.muted.length > 0 ? (
          <VStack gap={2} paddingBlockStart={2}>
            <Text type="supporting">
              Muted — excluded from discovery, briefs, and auto-learning. Click × to restore.
            </Text>
            <HStack as="ul" gap={2} wrap="wrap">
              {learned.muted.map((item) => (
                <VStack as="li" key={item._id}>
                  <Token
                    label={item.label}
                    size="sm"
                    color="gray"
                    isDisabled={busyLearnedId === item._id}
                    onRemove={() => onUnmuteLearned(item)}
                  />
                </VStack>
              ))}
            </HStack>
          </VStack>
        ) : null}
      </VStack>

      <VStack as="section" gap={3} aria-labelledby="discovery-heading">
        <VStack gap={1}>
          <Heading
            level={2}
            id="discovery-heading"
            className="text-2xl font-semibold tracking-tight"
          >
            Discovery
          </Heading>
          <Text as="p" color="secondary" className="text-sm md:text-base">
            Checks your sources automatically every 4 hours, slowing to every 24
            hours when inactive.
          </Text>
        </VStack>
        <VStack gap={0} className="rounded-xl border border-border">
          <VStack padding={4} className="border-b border-border">
            <Switch
              label="Automatic discovery"
              description={
                draft.enabled
                  ? "On — new matching articles appear on Home"
                  : "Off — only manually saved articles appear"
              }
              value={draft.enabled}
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
              onChange={(checked) => {
                setDraft({ ...draft, enabled: checked });
                setSaved(false);
              }}
            />
          </VStack>
          <VStack padding={4} className="border-b border-border">
            <Switch
              label="Research briefs"
              description={
                draft.briefsEnabled
                  ? "On — generates varied briefs from your reading and tracked topics"
                  : "Off — no automatic research briefs"
              }
              value={draft.briefsEnabled}
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
              onChange={(checked) => {
                setDraft({ ...draft, briefsEnabled: checked });
                setSaved(false);
              }}
            />
          </VStack>
          <VStack padding={4}>
            <Switch
              label="Learn from my reading"
              description={
                draft.autoLearnEnabled
                  ? "On — learns recurring topics and publications over multiple days, fading stale ones automatically"
                  : "Off — uses only the topics and sources you add manually"
              }
              value={draft.autoLearnEnabled}
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
              onChange={(checked) => {
                setDraft({ ...draft, autoLearnEnabled: checked });
                setSaved(false);
              }}
            />
          </VStack>
        </VStack>
      </VStack>

      <VStack gap={3} paddingBlockStart={6} className="border-t border-border">
        <HStack gap={3} hAlign="between" vAlign="center" wrap="wrap">
          <HStack gap={2} vAlign="center">
            {isDirty ? (
              <>
                <StatusDot variant="warning" label="Unsaved changes" />
                <Text as="p" color="secondary" className="text-sm" role="status">
                  You have unsaved changes
                </Text>
              </>
            ) : saved ? (
              <Text as="p" type="supporting" role="status">
                Changes saved
              </Text>
            ) : (
              <Text as="p" type="supporting">
                All changes saved
              </Text>
            )}
          </HStack>
          <HStack gap={2} vAlign="center">
            {isDirty ? (
              <Button
                type="button"
                label="Discard"
                variant="ghost"
                isDisabled={pending}
                onClick={onDiscard}
              />
            ) : null}
            <Button
              type="submit"
              label={pending ? "Saving…" : "Save changes"}
              variant="primary"
              isLoading={pending}
              isDisabled={!isDirty && !pending}
            />
          </HStack>
        </HStack>
        {error ? (
          <Text as="p" className="text-sm text-destructive" role="alert">
            {error}
          </Text>
        ) : null}
      </VStack>
      </VStack>
    </form>
  );
}

function ThemePreferenceSection() {
  const { theme, setTheme } = useAppearance();
  return (
    <VStack as="section" gap={3} aria-labelledby="theme-heading">
      <Heading
        level={2}
        id="theme-heading"
        className="text-2xl font-semibold tracking-tight"
      >
        Theme
      </Heading>
      <SegmentedControl
        label="Theme"
        size="sm"
        layout="fill"
        value={theme}
        onChange={(value) => setTheme(value as QueueThemeMode)}
      >
        <SegmentedControlItem value="paper" label="Paper" />
        <SegmentedControlItem value="light" label="Light" />
        <SegmentedControlItem value="dark" label="Obsidian" />
      </SegmentedControl>
    </VStack>
  );
}

export type XBookmarksNotice = {
  tone: "info" | "error";
  message: string;
};

function XBookmarksSection({
  enabled,
  initialConnection,
  initialNotice,
}: {
  enabled: boolean;
  initialConnection: XConnectionStatus | null;
  initialNotice: XBookmarksNotice | null;
}) {
  const router = useRouter();
  const [override, setOverride] = useState<{
    base: XConnectionStatus | null;
    value: XConnectionStatus | null;
  } | null>(null);
  const connection =
    override && override.base === initialConnection
      ? override.value
      : initialConnection;
  const setConnection = (
    updater:
      | XConnectionStatus
      | null
      | ((prev: XConnectionStatus | null) => XConnectionStatus | null),
  ) => {
    setOverride((prev) => {
      const current =
        prev && prev.base === initialConnection ? prev.value : initialConnection;
      const next = typeof updater === "function" ? updater(current) : updater;
      return { base: initialConnection, value: next };
    });
  };
  const [notice, setNotice] = useState<XBookmarksNotice | null>(initialNotice);
  const [syncing, setSyncing] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  async function onSyncNow() {
    setNotice(null);
    setSyncing(true);
    try {
      const result = await syncXBookmarksAction();
      if ("error" in result) {
        setNotice({ tone: "error", message: result.error });
        router.refresh();
        return;
      }
      if (result.alreadySyncing) {
        setNotice({
          tone: "info",
          message: "A bookmark sync is already in progress.",
        });
        return;
      }
      setConnection((prev) =>
        prev
          ? {
              ...prev,
              lastSyncedAt: Date.now(),
              lastSyncAdded: result.added,
              lastError: undefined,
              syncingSince: undefined,
            }
          : prev,
      );
      setNotice({
        tone: "info",
        message:
          result.added > 0
            ? `Saved ${result.added} new ${result.added === 1 ? "item" : "items"} from X bookmarks.`
            : "X bookmarks are already up to date.",
      });
      router.refresh();
    } catch (caught) {
      setNotice({
        tone: "error",
        message:
          caught instanceof Error
            ? caught.message
            : "Could not sync X bookmarks.",
      });
    } finally {
      setSyncing(false);
    }
  }

  async function onToggleAutoSync(checked: boolean) {
    setNotice(null);
    setToggling(true);
    try {
      const result = await setXSyncEnabledAction(checked);
      if ("error" in result) {
        setNotice({ tone: "error", message: result.error });
        return;
      }
      setConnection((prev) =>
        prev
          ? {
              ...prev,
              syncEnabled: checked,
              ...(checked ? { lastError: undefined } : {}),
            }
          : prev,
      );
      router.refresh();
    } catch (caught) {
      setNotice({
        tone: "error",
        message:
          caught instanceof Error
            ? caught.message
            : "Could not update X bookmark sync.",
      });
    } finally {
      setToggling(false);
    }
  }

  async function onDisconnect() {
    setNotice(null);
    setDisconnecting(true);
    try {
      const result = await disconnectXAction();
      if ("error" in result) {
        setNotice({ tone: "error", message: result.error });
        return;
      }
      setConnection(null);
      setNotice({ tone: "info", message: "Disconnected X account." });
      router.refresh();
    } catch (caught) {
      setNotice({
        tone: "error",
        message:
          caught instanceof Error
            ? caught.message
            : "Could not disconnect X account.",
      });
    } finally {
      setDisconnecting(false);
    }
  }

  const lastSyncedLabel = connection?.lastSyncedAt
    ? formatShortDateUtc(connection.lastSyncedAt)
    : null;

  return (
    <VStack as="section" gap={3} aria-labelledby="x-bookmarks-heading">
      <VStack gap={1}>
        <Heading
          level={2}
          id="x-bookmarks-heading"
          className="text-2xl font-semibold tracking-tight"
        >
          X bookmarks
        </Heading>
        <Text as="p" color="secondary" className="text-sm md:text-base">
          Import bookmarked articles and long-form posts from your X account into Saved.
        </Text>
      </VStack>

      {connection ? (
        <VStack gap={0} className="rounded-xl border border-border">
          <HStack
            gap={3}
            hAlign="between"
            vAlign="center"
            wrap="wrap"
            padding={4}
            className="border-b border-border"
          >
            <VStack gap={1} className="min-w-0 flex-1">
              <HStack gap={2} vAlign="center" wrap="wrap">
                <StatusDot
                  variant={connection.lastError ? "warning" : "success"}
                  label={
                    connection.lastError
                      ? "X sync issue"
                      : "X account connected"
                  }
                />
                <Text weight="medium" maxLines={1} hasTruncateTooltip={false}>
                  @{connection.xUsername}
                </Text>
                {connection.xName ? (
                  <Text
                    type="supporting"
                    maxLines={1}
                    hasTruncateTooltip={false}
                  >
                    {connection.xName}
                  </Text>
                ) : null}
              </HStack>
              {connection.lastError ? (
                <Text type="supporting">{connection.lastError}</Text>
              ) : lastSyncedLabel ? (
                <Text type="supporting">
                  Last synced {lastSyncedLabel}
                  {connection.lastSyncAdded !== undefined
                    ? ` · ${connection.lastSyncAdded} ${connection.lastSyncAdded === 1 ? "item" : "items"} added`
                    : ""}
                </Text>
              ) : (
                <Text type="supporting">
                  {connection.syncingSince
                    ? "Initial bookmark sync in progress…"
                    : "Ready to sync recent bookmarks (up to 800 exposed by X)."}
                </Text>
              )}
            </VStack>
            <HStack gap={2} vAlign="center">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                label={syncing ? "Syncing…" : "Sync now"}
                isLoading={syncing}
                isDisabled={syncing || disconnecting}
                onClick={onSyncNow}
              />
              {connection.lastError && enabled ? (
                <Button
                  href="/api/x/connect"
                  variant="secondary"
                  size="sm"
                  label="Reconnect"
                />
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                label={disconnecting ? "Disconnecting…" : "Disconnect"}
                isLoading={disconnecting}
                isDisabled={syncing || disconnecting}
                onClick={onDisconnect}
              />
            </HStack>
          </HStack>
          <VStack padding={4}>
            <Switch
              label="Automatic sync (every 4 hours)"
              description={
                connection.syncEnabled
                  ? "On — checks for new X bookmarks every 4 hours (probing 1 item first to minimize API cost)"
                  : "Off — sync only when you click Sync now"
              }
              value={connection.syncEnabled}
              isDisabled={toggling || disconnecting}
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
              onChange={onToggleAutoSync}
            />
          </VStack>
        </VStack>
      ) : (
        <HStack
          gap={3}
          hAlign="between"
          vAlign="center"
          wrap="wrap"
          padding={4}
          className="rounded-xl border border-border"
        >
          <VStack gap={1} className="min-w-0 flex-1">
            <HStack gap={2} vAlign="center">
              <StatusDot
                variant="neutral"
                label={enabled ? "Not connected" : "Not configured"}
              />
              <Text weight="medium">
                {enabled ? "Not connected" : "Setup required"}
              </Text>
            </HStack>
            <Text type="supporting">
              {enabled
                ? "Connect with X OAuth 2.0 (read-only bookmarks access). Linked articles are extracted automatically and standalone posts are saved as-is."
                : "Set X_CLIENT_ID and X_TOKEN_ENCRYPTION_KEY in Next.js and Convex, and register /api/x/callback in the X Developer Console."}
            </Text>
          </VStack>
          <StackItem size="static">
            {enabled ? (
              <Button
                href="/api/x/connect"
                variant="secondary"
                label="Connect X"
              />
            ) : (
              <Button
                type="button"
                variant="secondary"
                label="Connect X"
                isDisabled
              />
            )}
          </StackItem>
        </HStack>
      )}

      {notice ? (
        <Text
          as="p"
          className={
            notice.tone === "error"
              ? "text-sm text-destructive"
              : "text-sm text-muted-foreground"
          }
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.message}
        </Text>
      ) : null}
    </VStack>
  );
}

function DeveloperSection({
  initialMagazineControl,
  initialBackgroundControl,
}: {
  initialMagazineControl: DevMagazineCronControl | null;
  initialBackgroundControl: DevCronControl | null;
}) {
  const router = useRouter();
  const [magazineOverride, setMagazineOverride] = useState<{
    base: DevMagazineCronControl;
    value: DevMagazineCronControl;
  } | null>(null);
  const magazineControl =
    initialMagazineControl &&
    magazineOverride &&
    magazineOverride.base === initialMagazineControl
      ? magazineOverride.value
      : initialMagazineControl;
  const [togglingMagazine, setTogglingMagazine] = useState(false);
  const [magazineError, setMagazineError] = useState<string | null>(null);

  const [backgroundOverride, setBackgroundOverride] = useState<{
    base: DevCronControl;
    value: DevCronControl;
  } | null>(null);
  const backgroundControl =
    initialBackgroundControl &&
    backgroundOverride &&
    backgroundOverride.base === initialBackgroundControl
      ? backgroundOverride.value
      : initialBackgroundControl;
  const [togglingBackground, setTogglingBackground] = useState(false);
  const [backgroundError, setBackgroundError] = useState<string | null>(null);

  async function onToggleMagazineCron(checked: boolean) {
    if (!initialMagazineControl || !magazineControl) return;
    setMagazineError(null);
    setTogglingMagazine(true);
    try {
      const result = await setDevMagazineCronEnabledAction(checked);
      if ("error" in result) {
        setMagazineError(result.error);
        return;
      }
      setMagazineOverride({
        base: initialMagazineControl,
        value: { ...magazineControl, enabled: result.enabled },
      });
      router.refresh();
    } catch (caught) {
      setMagazineError(
        caught instanceof Error
          ? caught.message
          : "Could not update weekly magazine cron.",
      );
    } finally {
      setTogglingMagazine(false);
    }
  }

  async function onToggleBackgroundCrons(checked: boolean) {
    if (!initialBackgroundControl || !backgroundControl) return;
    setBackgroundError(null);
    setTogglingBackground(true);
    try {
      const result = await setDevBackgroundCronEnabledAction(checked);
      if ("error" in result) {
        setBackgroundError(result.error);
        return;
      }
      setBackgroundOverride({
        base: initialBackgroundControl,
        value: { ...backgroundControl, enabled: result.enabled },
      });
      router.refresh();
    } catch (caught) {
      setBackgroundError(
        caught instanceof Error
          ? caught.message
          : "Could not update background crons.",
      );
    } finally {
      setTogglingBackground(false);
    }
  }

  return (
    <VStack as="section" gap={3} aria-labelledby="developer-heading">
      <VStack gap={1}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Heading
            level={2}
            id="developer-heading"
            className="text-2xl font-semibold tracking-tight"
          >
            Developer
          </Heading>
          <Token label="Dev only" size="sm" color="gray" />
        </HStack>
        <Text as="p" color="secondary" className="text-sm md:text-base">
          Controls for this local development deployment. Hidden in production.
        </Text>
      </VStack>
      <VStack gap={0} className="rounded-xl border border-border">
        {backgroundControl ? (
          <VStack
            padding={4}
            className={magazineControl ? "border-b border-border" : undefined}
          >
            <Switch
              label="Background crons"
              description={
                !backgroundControl.available
                  ? "Unavailable — run npx convex env set ALLOW_DEV_CONTROLS true on your dev Convex deployment to pause dev crons by default"
                  : backgroundControl.enabled
                    ? "On — discovery, research briefs, interest learning, X sync, search indexing sweeps, and cleanup crons run in this dev deployment"
                    : "Off — background crons are paused in this dev deployment to conserve Convex quota (manual triggers and enqueue-triggered indexing still work)"
              }
              value={backgroundControl.enabled}
              isLoading={togglingBackground}
              isDisabled={!backgroundControl.available || togglingBackground}
              disabledMessage={
                !backgroundControl.available
                  ? "Set ALLOW_DEV_CONTROLS=true on your dev Convex deployment to enable."
                  : undefined
              }
              status={
                backgroundError
                  ? { type: "error", message: backgroundError }
                  : undefined
              }
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
              onChange={onToggleBackgroundCrons}
            />
          </VStack>
        ) : null}
        {magazineControl ? (
          <VStack padding={4}>
            <Switch
              label="Weekly Friday magazine"
              description={
                !magazineControl.available
                  ? "Unavailable — run npx convex env set ALLOW_DEV_CONTROLS true on your dev Convex deployment to enable this toggle"
                  : magazineControl.enabled
                    ? "On — the Friday cron generates weekly issues for all users in this dev deployment"
                    : "Off — automatic Friday cron is paused for this dev deployment (manual Assemble and Re-illustrate still work)"
              }
              value={magazineControl.enabled}
              isLoading={togglingMagazine}
              isDisabled={!magazineControl.available || togglingMagazine}
              disabledMessage={
                !magazineControl.available
                  ? "Set ALLOW_DEV_CONTROLS=true on your dev Convex deployment to enable."
                  : undefined
              }
              status={
                magazineError
                  ? { type: "error", message: magazineError }
                  : undefined
              }
              labelPosition="start"
              labelSpacing="spread"
              width="100%"
              onChange={onToggleMagazineCron}
            />
          </VStack>
        ) : null}
      </VStack>
    </VStack>
  );
}

export function SettingsView({
  settings,
  learned = null,
  loadError = null,
  safariEnabled = false,
  xEnabled = false,
  xConnection = null,
  xNotice = null,
  devMagazineCron = null,
  devBackgroundCron = null,
}: {
  settings: Preferences | null;
  learned?: LearnedInterestsSnapshot | null;
  loadError?: string | null;
  safariEnabled?: boolean;
  xEnabled?: boolean;
  xConnection?: XConnectionStatus | null;
  xNotice?: XBookmarksNotice | null;
  devMagazineCron?: DevMagazineCronControl | null;
  devBackgroundCron?: DevCronControl | null;
}) {
  return (
    <PageFrame label="Digest settings">
      <Heading
        level={1}
        className="text-[26px] font-bold tracking-[-0.03em] text-foreground"
      >
        Settings
      </Heading>
      <ThemePreferenceSection />
      <XBookmarksSection
        enabled={xEnabled}
        initialConnection={xConnection}
        initialNotice={xNotice}
      />
      {settings ? (
        <SettingsForm
          initial={draftFromServer(settings)}
          initialLearned={learned}
        />
      ) : (
        <Text as="p" className="text-sm text-destructive" role="alert">
          {loadError ?? "Could not load settings."}
        </Text>
      )}
      {devMagazineCron || devBackgroundCron ? (
        <DeveloperSection
          initialMagazineControl={devMagazineCron}
          initialBackgroundControl={devBackgroundCron}
        />
      ) : null}
      {safariEnabled && (
        <VStack paddingBlockStart={6}>
          <Link href="/extension/connect">Manage Safari connections</Link>
        </VStack>
      )}
    </PageFrame>
  );
}

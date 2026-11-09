"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { X } from "lucide-react";
import { api } from "../../convex/_generated/api";
import { AppChrome } from "@/components/app-chrome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CADENCES,
  MAX_SOURCES,
  MAX_TOPICS,
  cadenceLabel,
  normalizeSourceUrl,
  normalizeTopics,
  type Cadence,
  type SourceLink,
} from "../../shared/settings";

type Draft = {
  topics: string[];
  topicDraft: string;
  sources: SourceLink[];
  urlDraft: string;
  cadence: Cadence;
  enabled: boolean;
};

const fieldClass =
  "h-11 rounded-full border-white/10 bg-white/6 px-4 text-[15px] text-white placeholder:text-white/35 md:h-12 md:text-base";

function draftFromServer(settings: {
  topics: string[];
  sources: SourceLink[];
  cadence: Cadence;
  enabled: boolean;
}): Draft {
  return {
    topics: settings.topics,
    topicDraft: "",
    sources: settings.sources,
    urlDraft: "",
    cadence: settings.cadence,
    enabled: settings.enabled,
  };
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
    return { draft, error: `Add at most ${MAX_SOURCES} links.` };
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

function SettingsForm({ initial }: { initial: Draft }) {
  const save = useMutation(api.settings.save);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);

  function commitTopic() {
    if (!draft.topicDraft.trim()) {
      return true;
    }
    const next = addTopics(draft, draft.topicDraft);
    setDraft(next.draft);
    setError(next.error);
    return next.error === null;
  }

  function commitLink() {
    if (!draft.urlDraft.trim()) {
      return true;
    }
    const next = addLink(draft, draft.urlDraft);
    setDraft(next.draft);
    setError(next.error);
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
      const stored = await save({
        topics: next.topics,
        cadence: next.cadence,
        enabled: next.enabled,
        urls: next.sources.map((source) => source.url),
      });
      setDraft(draftFromServer(stored));
      setSaved(true);
    } catch (caught) {
      setError(
        caught instanceof ConvexError && typeof caught.data === "string"
          ? caught.data
          : "Could not save settings.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-8 md:gap-10">
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="queue-section-label">Topics</h2>
          <p className="text-sm text-white/45 md:text-base">
            Subjects you want from those sites. {draft.topics.length}/{MAX_TOPICS}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={draft.topicDraft}
            onChange={(event) => {
              setDraft({ ...draft, topicDraft: event.target.value });
              setSaved(false);
            }}
            onKeyDown={onTopicKeyDown}
            placeholder="AI, TypeScript, games"
            aria-label="Add a topic"
            className={fieldClass}
          />
          <Button
            type="button"
            onClick={commitTopic}
            disabled={!draft.topicDraft.trim()}
            className="h-11 rounded-full px-5 sm:flex-none md:h-12"
          >
            Add
          </Button>
        </div>
        {draft.topics.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {draft.topics.map((topic) => (
              <li key={topic}>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm text-white hover:bg-white/16 md:text-base"
                  onClick={() => {
                    setDraft({
                      ...draft,
                      topics: draft.topics.filter((item) => item !== topic),
                    });
                    setSaved(false);
                  }}
                >
                  {topic}
                  <X className="size-3.5 text-white/60" strokeWidth={2} />
                  <span className="sr-only">Remove {topic}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="queue-section-label">Links</h2>
          <p className="text-sm text-white/45 md:text-base">
            Sites the digest stays inside. {draft.sources.length}/{MAX_SOURCES}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            type="text"
            inputMode="url"
            autoComplete="url"
            value={draft.urlDraft}
            onChange={(event) => {
              setDraft({ ...draft, urlDraft: event.target.value });
              setSaved(false);
            }}
            onKeyDown={onLinkKeyDown}
            placeholder="https://news.ycombinator.com/"
            aria-label="Add a link"
            className={fieldClass}
          />
          <Button
            type="button"
            onClick={commitLink}
            disabled={!draft.urlDraft.trim()}
            className="h-11 rounded-full px-5 sm:flex-none md:h-12"
          >
            Add
          </Button>
        </div>
        {draft.sources.length > 0 ? (
          <ul className="flex flex-col">
            {draft.sources.map((source) => (
              <li
                key={source.url}
                className="flex items-center justify-between gap-3 border-b border-white/10 py-3"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[15px] text-white md:text-lg">
                    {source.host}
                  </span>
                  <span className="block truncate text-sm text-white/40">
                    {source.url}
                  </span>
                </span>
                <button
                  type="button"
                  className="shrink-0 rounded-full px-3 py-1.5 text-sm text-white/70 hover:bg-white/8 hover:text-white"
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
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="queue-section-label">Schedule</h2>
          <p className="text-sm text-white/45 md:text-base">
            How often to check these sites.
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Schedule">
          {CADENCES.map((cadence) => {
            const selected = draft.cadence === cadence;
            return (
              <button
                key={cadence}
                type="button"
                role="radio"
                aria-checked={selected}
                className={
                  selected
                    ? "rounded-full bg-white px-4 py-2 text-sm text-black md:text-base"
                    : "rounded-full border border-white/15 px-4 py-2 text-sm text-white/80 hover:bg-white/8 md:text-base"
                }
                onClick={() => {
                  setDraft({ ...draft, cadence });
                  setSaved(false);
                }}
              >
                {cadenceLabel(cadence)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 px-4 py-3 text-left"
          onClick={() => {
            setDraft({ ...draft, enabled: !draft.enabled });
            setSaved(false);
          }}
        >
          <span>
            <span className="block text-[15px] text-white md:text-lg">
              Scheduled digest
            </span>
            <span className="block text-sm text-white/45">
              {draft.enabled ? "On" : "Off"}
            </span>
          </span>
          <span
            aria-hidden
            className={
              draft.enabled
                ? "relative h-7 w-12 shrink-0 rounded-full bg-white"
                : "relative h-7 w-12 shrink-0 rounded-full bg-white/15"
            }
          >
            <span
              className={
                draft.enabled
                  ? "absolute top-0.5 left-5 size-6 rounded-full bg-black"
                  : "absolute top-0.5 left-0.5 size-6 rounded-full bg-white"
              }
            />
          </span>
        </button>
      </section>

      <div className="flex flex-col items-start gap-3">
        <div className="flex items-center gap-3">
          <Button
            type="submit"
            disabled={pending}
            className="h-11 rounded-full px-6 md:h-12"
          >
            {pending ? "Saving…" : "Save"}
          </Button>
          {saved ? <p className="text-sm text-white/55">Saved</p> : null}
        </div>
        {error ? (
          <p className="text-sm text-red-300" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}

export function SettingsView() {
  const settings = useQuery(api.settings.get);

  return (
    <AppChrome>
      <section
        className="queue-frame mx-auto w-full flex-1 pb-28 pt-5 md:pb-36 md:pt-9"
        aria-label="Digest settings"
      >
        {settings === undefined ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-8 w-32 rounded-lg bg-white/8" />
            <Skeleton className="h-12 rounded-full bg-white/8" />
            <Skeleton className="h-12 rounded-full bg-white/8" />
            <Skeleton className="h-12 w-28 rounded-full bg-white/8" />
          </div>
        ) : (
          <SettingsForm initial={draftFromServer(settings)} />
        )}
      </section>
    </AppChrome>
  );
}

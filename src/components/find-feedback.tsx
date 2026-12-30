"use client";

import { useOptimistic, useState, useTransition } from "react";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { setBriefFeedbackAction, setFindVoteAction } from "@/app/actions";
import { ChromeIconButton } from "@/components/chrome/primitives";
import type {
  BriefFeedback as BriefFeedbackValue,
  FindVote,
} from "@/lib/reader-api";

type ThumbChoice<T extends string> = {
  value: T;
  label: string;
  Icon: typeof ThumbsUp;
};

const findChoices: readonly ThumbChoice<FindVote>[] = [
  { value: "up", label: "More like this", Icon: ThumbsUp },
  { value: "down", label: "Less like this", Icon: ThumbsDown },
];

const briefChoices: readonly ThumbChoice<BriefFeedbackValue>[] = [
  { value: "helpful", label: "More like this", Icon: ThumbsUp },
  { value: "dismissed", label: "Less like this", Icon: ThumbsDown },
];

type ThumbVoteController<T extends string> = {
  selected: T | null;
  pending: boolean;
  failedSource: string | null;
  choose: (value: T, source?: string) => void;
};

export type FindVoteController = ThumbVoteController<FindVote>;

function useThumbVote<T extends string>(
  targetId: string | undefined,
  initial: T | undefined,
  persist: (
    id: string,
    next: T | null,
  ) => Promise<{ ok?: boolean; error?: string }>,
): ThumbVoteController<T> {
  const [selected, select] = useOptimistic<T | null>(initial ?? null);
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<{
    targetId: string;
    source: string;
  } | null>(null);
  const failedSource =
    failure && failure.targetId === targetId ? failure.source : null;

  function choose(value: T, source = "default") {
    if (!targetId || pending) return;
    const activeId = targetId;
    const next = selected === value ? null : value;
    setFailure(null);
    startTransition(async () => {
      select(next);
      try {
        const result = await persist(activeId, next);
        if (result.error) {
          setFailure({ targetId: activeId, source });
        }
      } catch {
        setFailure({ targetId: activeId, source });
      }
    });
  }

  return { selected, pending, failedSource, choose };
}

function ThumbFeedbackGroup<T extends string>({
  ariaLabel,
  choices,
  state,
  source,
}: {
  ariaLabel: string;
  choices: readonly ThumbChoice<T>[];
  state: ThumbVoteController<T>;
  source: string;
}) {
  const failed = state.failedSource === source;

  return (
    <HStack
      role="group"
      aria-label={ariaLabel}
      gap={0}
      vAlign="center"
      className="relative shrink-0"
    >
      {choices.map(({ value, label, Icon }) => (
        <ChromeIconButton
          key={value}
          aria-label={label}
          title={state.selected === value ? "Undo vote" : label}
          aria-pressed={state.selected === value}
          aria-disabled={state.pending}
          active={state.selected === value}
          onClick={() => state.choose(value, source)}
        >
          <Icon
            aria-hidden="true"
            className="size-4"
            fill={state.selected === value ? "currentColor" : "none"}
          />
        </ChromeIconButton>
      ))}
      {failed ? (
        <Text
          role="alert"
          className="queue-chrome-pill absolute right-0 top-full z-10 mt-1 whitespace-nowrap px-2.5 py-1 text-xs text-destructive"
        >
          Vote failed. Try again.
        </Text>
      ) : null}
    </HStack>
  );
}

export function useFindVote(
  findId: string | undefined,
  vote?: FindVote,
): FindVoteController {
  return useThumbVote(findId, vote, setFindVoteAction);
}

export function FindFeedback({
  findId,
  title,
  vote,
  controller,
  source = "default",
}: {
  findId: string;
  title: string;
  vote?: FindVote;
  controller?: FindVoteController;
  source?: string;
}) {
  const local = useFindVote(controller ? undefined : findId, vote);
  const state = controller ?? local;

  return (
    <ThumbFeedbackGroup
      ariaLabel={`Recommendations like ${title}`}
      choices={findChoices}
      state={state}
      source={source}
    />
  );
}

export function BriefFeedback({
  articleId,
  title,
  feedback,
  source = "default",
}: {
  articleId: string;
  title: string;
  feedback?: BriefFeedbackValue;
  source?: string;
}) {
  const state = useThumbVote(articleId, feedback, setBriefFeedbackAction);

  return (
    <ThumbFeedbackGroup
      ariaLabel={`Briefs like ${title}`}
      choices={briefChoices}
      state={state}
      source={source}
    />
  );
}

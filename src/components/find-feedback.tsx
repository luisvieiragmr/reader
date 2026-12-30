"use client";

import { useOptimistic, useState, useTransition } from "react";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { setFindVoteAction } from "@/app/actions";
import { ChromeIconButton } from "@/components/chrome/primitives";
import type { FindVote } from "@/lib/reader-api";

const choices = [
  { value: "up", label: "More like this", Icon: ThumbsUp },
  { value: "down", label: "Less like this", Icon: ThumbsDown },
] as const;

export type FindVoteController = {
  selected: FindVote | null;
  pending: boolean;
  failedSource: string | null;
  choose: (value: FindVote, source?: string) => void;
};

export function useFindVote(
  findId: string | undefined,
  vote?: FindVote,
): FindVoteController {
  const [selected, select] = useOptimistic<FindVote | null>(vote ?? null);
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<{
    findId: string;
    source: string;
  } | null>(null);
  const failedSource =
    failure && failure.findId === findId ? failure.source : null;

  function choose(value: FindVote, source = "default") {
    if (!findId || pending) return;
    const targetFindId = findId;
    const next = selected === value ? null : value;
    setFailure(null);
    startTransition(async () => {
      select(next);
      try {
        const result = await setFindVoteAction(targetFindId, next);
        if ("error" in result) {
          setFailure({ findId: targetFindId, source });
        }
      } catch {
        setFailure({ findId: targetFindId, source });
      }
    });
  }

  return { selected, pending, failedSource, choose };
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
  const failed = state.failedSource === source;

  return (
    <HStack
      role="group"
      aria-label={`Recommendations like ${title}`}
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

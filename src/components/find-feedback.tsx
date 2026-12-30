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

export function FindFeedback({
  findId, title, vote, overlay = false,
}: {
  findId: string;
  title: string;
  vote?: FindVote;
  overlay?: boolean;
}) {
  const [selected, select] = useOptimistic<FindVote | null>(vote ?? null);
  const [pending, startTransition] = useTransition();
  const [failedForId, setFailedForId] = useState<string | null>(null);
  const failed = failedForId === findId;

  function choose(value: FindVote) {
    if (pending) return;
    const targetFindId = findId;
    const next = selected === value ? null : value;
    setFailedForId(null);
    startTransition(async () => {
      select(next);
      try {
        const result = await setFindVoteAction(targetFindId, next);
        if ("error" in result) setFailedForId(targetFindId);
      } catch {
        setFailedForId(targetFindId);
      }
    });
  }

  return (
    <HStack
      role="group"
      aria-label={`Recommendations like ${title}`}
      gap={0}
      vAlign="center"
      className={overlay ? "queue-chrome-pill absolute right-2 top-2" : "relative shrink-0"}
    >
      {choices.map(({ value, label, Icon }) => (
        <ChromeIconButton
          key={value}
          aria-label={label}
          title={selected === value ? "Undo vote" : label}
          aria-pressed={selected === value}
          aria-disabled={pending}
          active={selected === value}
          onClick={() => choose(value)}
        >
          <Icon aria-hidden="true" className="size-4" fill={selected === value ? "currentColor" : "none"} />
        </ChromeIconButton>
      ))}
      {failed ? (
        <Text
          role="alert"
          className={
            overlay
              ? "queue-chrome-pill absolute right-0 top-full z-10 mt-1 max-w-36 px-2 py-1 text-center text-xs leading-tight text-destructive"
              : "queue-chrome-pill absolute right-0 top-full z-10 mt-1 whitespace-nowrap px-2.5 py-1 text-xs text-destructive"
          }
        >
          Vote failed. Try again.
        </Text>
      ) : null}
    </HStack>
  );
}

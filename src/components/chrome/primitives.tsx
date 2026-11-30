"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { cn } from "cn";

export function PageFrame({
  children,
  label,
  className,
}: {
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  return (
    <VStack
      as="section"
      gap={6}
      aria-label={label}
      className={cn(
        "mx-auto w-full max-w-3xl flex-1 px-4 pb-28 pt-3 sm:px-6 sm:pt-[14px]",
        className,
      )}
    >
      {children}
    </VStack>
  );
}

export function ChromePill({
  children,
  elevation = "sm",
  className,
}: {
  children: ReactNode;
  elevation?: "sm" | "lg";
  className?: string;
}) {
  return (
    <div
      data-elevation={elevation === "lg" ? "lg" : undefined}
      className={cn("queue-chrome-pill", className)}
    >
      {children}
    </div>
  );
}

export const ChromeCircleButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }
>(function ChromeCircleButton(
  { active = false, className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-active={active || undefined}
      className={cn("queue-focus queue-chrome-circle", className)}
      {...props}
    />
  );
});

export const ChromeIconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }
>(function ChromeIconButton(
  { active = false, className, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-active={active || undefined}
      className={cn("queue-focus queue-chrome-icon", className)}
      {...props}
    />
  );
});

export function SectionHeader({
  id,
  title,
  href,
  actionLabel,
  action,
  className,
}: {
  id?: string;
  title: string;
  href?: string;
  actionLabel?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <HStack
      gap={3}
      hAlign="between"
      vAlign="center"
      className={cn("w-full", className)}
    >
      <Heading
        level={2}
        id={id}
        className="text-[13px] font-semibold tracking-tight text-foreground"
      >
        {title}
      </Heading>
      {action ??
        (href && actionLabel ? (
          <Link
            href={href}
            className="queue-focus rounded-sm text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <Text color="inherit" className="text-[11.5px]">
              {actionLabel}
            </Text>
          </Link>
        ) : null)}
    </HStack>
  );
}

export function ProgressHairline({
  value,
  label = "Reading progress",
  showTrack = false,
  className,
}: {
  value: number;
  label?: string;
  showTrack?: boolean;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <progress
      value={clamped}
      max={100}
      aria-label={label}
      data-track={showTrack ? "visible" : "hidden"}
      className={cn("queue-progress-hairline", className)}
    />
  );
}

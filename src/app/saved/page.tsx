"use client";

import { Suspense } from "react";
import { Show } from "@clerk/nextjs";
import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { LoginSurface } from "@/components/login-surface";
import { QueueView } from "@/components/queue-view";
import { Skeleton } from "@/components/ui/skeleton";

function SavedFallback() {
  return (
    <main className="flex min-h-dvh flex-col bg-[#0c0c0c] px-5 pt-16">
      <Skeleton className="mx-auto mb-6 h-10 w-40 rounded-lg bg-white/8" />
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Skeleton className="h-12 rounded-xl bg-white/8" />
        <Skeleton className="h-12 rounded-xl bg-white/8" />
        <Skeleton className="h-12 rounded-xl bg-white/8" />
      </div>
    </main>
  );
}

export default function SavedPage() {
  return (
    <>
      <Show when="signed-out">
        <LoginSurface />
      </Show>
      <Show when="signed-in">
        <AuthLoading>
          <SavedFallback />
        </AuthLoading>
        <Authenticated>
          <Suspense fallback={<SavedFallback />}>
            <QueueView />
          </Suspense>
        </Authenticated>
        <Unauthenticated>
          <LoginSurface />
        </Unauthenticated>
      </Show>
    </>
  );
}

import { Suspense } from "react";
import { ChatView } from "@/components/chat-view";
import { LoginSurface } from "@/components/login-surface";
import { Skeleton } from "@/components/ui/skeleton";
import { readerErrorMessage } from "@/lib/convex-request";
import { openViewer, readPreferences } from "@/lib/reader-server";

export const maxDuration = 60;

function ChatFallback() {
  return (
    <main className="flex min-h-dvh flex-col bg-body px-5 pt-16 text-primary">
      <Skeleton className="mx-auto mb-6 h-10 w-40 rounded-lg bg-muted" />
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
      </div>
    </main>
  );
}

function ConvexAuthMismatch() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-body px-6 text-center text-primary">
      <p className="font-serif text-[1.7rem] font-semibold tracking-[-0.04em]">
        Q
      </p>
      <p className="mt-3 max-w-md text-[15px] leading-6 text-secondary">
        Signed in with Clerk, but Convex has not accepted the session token yet.
        Create the Clerk JWT template named convex, then reload.
      </p>
    </main>
  );
}

async function ChatContent() {
  const viewer = await openViewer();
  if (viewer.status === "signed-out") {
    return <LoginSurface />;
  }
  if (viewer.status === "missing-convex-token") {
    return <ConvexAuthMismatch />;
  }

  try {
    const preferences = await readPreferences(viewer.convex);
    return <ChatView onboarded={preferences.persisted} />;
  } catch (error) {
    return (
      <ChatView
        onboarded={false}
        loadError={readerErrorMessage(error, "Could not load preferences.")}
      />
    );
  }
}

export default function ChatPage() {
  return (
    <Suspense fallback={<ChatFallback />}>
      <ChatContent />
    </Suspense>
  );
}

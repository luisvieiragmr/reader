import { Suspense } from "react";
import { AppChromeHidden } from "@/components/app-chrome";
import { ChatView } from "@/components/chat-view";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { ChatSkeleton } from "@/components/page-skeletons";
import { readerErrorMessage } from "@/lib/convex-request";
import { openViewer, readPreferences } from "@/lib/reader-server";

export const maxDuration = 60;

async function ChatContent() {
  const viewer = await openViewer();
  if (viewer.status === "signed-out") {
    return (
      <AppChromeHidden>
        <LoginSurface />
      </AppChromeHidden>
    );
  }
  if (viewer.status === "missing-convex-token") {
    return <ConvexAuthMismatch />;
  }

  let onboarded = false;
  let loadError: string | null = null;
  try {
    const preferences = await readPreferences(viewer.convex);
    onboarded = preferences.persisted;
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load preferences.");
  }

  return <ChatView onboarded={onboarded} loadError={loadError} />;
}

export default function ChatPage() {
  return (
    <Suspense fallback={<ChatSkeleton />}>
      <ChatContent />
    </Suspense>
  );
}

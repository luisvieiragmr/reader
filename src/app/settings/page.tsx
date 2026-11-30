import { Suspense } from "react";
import { LoginSurface } from "@/components/login-surface";
import { SettingsView } from "@/components/settings-view";
import { Skeleton } from "@/components/ui/skeleton";
import { readerErrorMessage } from "@/lib/convex-request";
import { openViewer, readPreferences } from "@/lib/reader-server";

export const maxDuration = 60;

function SettingsFallback() {
  return (
    <main className="flex min-h-dvh flex-col bg-body px-5 pt-16 text-primary">
      <Skeleton className="mx-auto mb-6 h-10 w-40 rounded-lg bg-muted" />
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
      </div>
    </main>
  );
}

async function SettingsContent() {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return <LoginSurface />;
  }

  try {
    const settings = await readPreferences(viewer.convex);
    return <SettingsView settings={settings} />;
  } catch (error) {
    return (
      <SettingsView
        settings={null}
        loadError={readerErrorMessage(error, "Could not load settings.")}
      />
    );
  }
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsFallback />}>
      <SettingsContent />
    </Suspense>
  );
}

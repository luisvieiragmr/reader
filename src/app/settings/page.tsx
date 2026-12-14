import { Suspense } from "react";
import { LoginSurface } from "@/components/login-surface";
import { SettingsView } from "@/components/settings-view";
import { Skeleton } from "@/components/ui/skeleton";
import { readerErrorMessage } from "@/lib/convex-request";
import {
  openViewer,
  readLearnedInterests,
  readPreferences,
} from "@/lib/reader-server";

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

  const safariEnabled = (process.env.SAFARI_EXTENSION_SECRET?.length ?? 0) >= 32;

  const [{ settings, loadError }, learned] = await Promise.all([
    readPreferences(viewer.convex)
      .then((settings) => ({ settings, loadError: null }))
      .catch((error: unknown) => ({
        settings: null,
        loadError: readerErrorMessage(error, "Could not load settings."),
      })),
    readLearnedInterests(viewer.convex).catch(() => null),
  ]);
  return (
    <SettingsView
      settings={settings}
      learned={learned}
      loadError={loadError}
      safariEnabled={safariEnabled}
    />
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsFallback />}>
      <SettingsContent />
    </Suspense>
  );
}

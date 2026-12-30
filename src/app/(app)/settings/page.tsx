import { Suspense } from "react";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { SettingsSkeleton } from "@/components/page-skeletons";
import { SettingsView, type XBookmarksNotice } from "@/components/settings-view";
import { readerErrorMessage } from "@/lib/convex-request";
import {
  openViewer,
  readDevBackgroundCronControl,
  readDevMagazineCronControl,
  readLearnedInterests,
  readPreferences,
  readXConnectionStatus,
} from "@/lib/reader-server";
import { isXBookmarksConfigured } from "@/lib/x-oauth";

export const maxDuration = 60;

function parseXNotice(params: {
  x?: string;
  x_error?: string;
}): XBookmarksNotice | null {
  if (params.x === "connected") {
    return {
      tone: "info",
      message: "Connected X account — syncing your recent bookmarks now.",
    };
  }
  switch (params.x_error) {
    case "denied":
      return { tone: "error", message: "X authorization was canceled." };
    case "invalid_state":
      return {
        tone: "error",
        message: "That X sign-in session expired. Try connecting again.",
      };
    case "unavailable":
      return {
        tone: "error",
        message: "X bookmarks integration is not configured yet.",
      };
    case "failed":
      return {
        tone: "error",
        message: "Could not complete X connection. Check your X app credentials and try again.",
      };
    default:
      return null;
  }
}

async function SettingsContent({
  searchParams,
}: {
  searchParams: Promise<{ x?: string; x_error?: string }>;
}) {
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

  const safariEnabled = (process.env.SAFARI_EXTENSION_SECRET?.length ?? 0) >= 32;
  const xEnabled = isXBookmarksConfigured();
  const isDev = process.env.NODE_ENV === "development";
  const resolvedSearchParams = await searchParams;
  const xNotice = parseXNotice(resolvedSearchParams);

  const [
    { settings, loadError },
    learned,
    xConnection,
    devMagazineCron,
    devBackgroundCron,
  ] = await Promise.all([
      readPreferences(viewer.convex)
        .then((settings) => ({ settings, loadError: null }))
        .catch((error: unknown) => ({
          settings: null,
          loadError: readerErrorMessage(error, "Could not load settings."),
        })),
      readLearnedInterests(viewer.convex).catch(() => null),
      readXConnectionStatus(viewer.convex).catch(() => null),
      isDev
        ? readDevMagazineCronControl(viewer.convex).catch(() => null)
        : Promise.resolve(null),
      isDev
        ? readDevBackgroundCronControl(viewer.convex).catch(() => null)
        : Promise.resolve(null),
    ]);
  return (
    <SettingsView
      settings={settings}
      learned={learned}
      loadError={loadError}
      safariEnabled={safariEnabled}
      xEnabled={xEnabled}
      xConnection={xConnection}
      xNotice={xNotice}
      devMagazineCron={devMagazineCron}
      devBackgroundCron={devBackgroundCron}
    />
  );
}

export default function SettingsPage(props: {
  searchParams: Promise<{ x?: string; x_error?: string }>;
}) {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsContent searchParams={props.searchParams} />
    </Suspense>
  );
}

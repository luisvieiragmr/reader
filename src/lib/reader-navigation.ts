export type NavigationLike = {
  currentEntry?: { index: number } | null;
  entries?: () => ReadonlyArray<{ url?: string | null }>;
};

const AUTH_PREFIXES = ["/sign-in", "/sign-up", "/oauth-consent"] as const;

function isAuthPath(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    return AUTH_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
  } catch {
    return false;
  }
}

export function shouldUseHistoryBack({
  navigation,
  hasInAppHistory = false,
  historyLength,
  referrer,
  currentOrigin,
}: {
  navigation?: NavigationLike | null;
  hasInAppHistory?: boolean;
  historyLength: number;
  referrer: string;
  currentOrigin: string;
}): boolean {
  const currentIndex = navigation?.currentEntry?.index;
  if (typeof currentIndex === "number") {
    if (currentIndex <= 0) {
      return false;
    }
    const previousUrl = navigation?.entries?.()[currentIndex - 1]?.url;
    if (previousUrl && isAuthPath(previousUrl)) {
      return false;
    }
    return true;
  }

  if (hasInAppHistory) {
    return true;
  }
  if (historyLength <= 1) {
    return false;
  }
  if (referrer) {
    try {
      const parsed = new URL(referrer);
      if (parsed.origin !== currentOrigin) {
        return false;
      }
      if (isAuthPath(referrer)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

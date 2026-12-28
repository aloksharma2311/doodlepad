/**
 * Reads public Supabase client config from Vite env vars.
 * Only VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are allowed here.
 * Never add a service-role or secret key.
 */
export const getCloudConfig = () => {
  const url = (import.meta.env.VITE_SUPABASE_URL || "").trim();
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();
  return { url, anonKey };
};

export const isCloudEnabled = (): boolean => {
  const { url, anonKey } = getCloudConfig();
  return Boolean(url && anonKey);
};

export const getSupabaseStorageKeyPrefix = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    const projectRef = parsed.hostname.split(".")[0];
    return projectRef ? `sb-${projectRef}-auth-token` : null;
  } catch {
    return null;
  }
};

/**
 * Checks whether the current browser context appears to have a stored
 * Supabase session OR is returning from a PKCE OAuth redirect (?code=...).
 * Used to avoid creating the Supabase client (and making network calls)
 * for signed-out visitors.
 */
export const shouldInitializeCloudClient = (): boolean => {
  if (!isCloudEnabled()) {
    return false;
  }
  if (typeof window === "undefined") {
    return false;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has("code") && params.has("state")) {
      return true;
    }
    if (params.has("code")) {
      return true;
    }
  } catch {
    // ignore URL parsing errors
  }

  try {
    const { url } = getCloudConfig();
    const expectedKey = getSupabaseStorageKeyPrefix(url);
    if (expectedKey && window.localStorage.getItem(expectedKey)) {
      return true;
    }
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        return true;
      }
    }
  } catch {
    // ignore storage access errors
  }

  return false;
};

export type CloudKeyKind = "publishable" | "legacy-jwt" | "unknown" | "missing";

export interface CloudDiagnostics {
  enabled: boolean;
  urlPresent: boolean;
  keyPresent: boolean;
  keyKind: CloudKeyKind;
  urlLooksValid: boolean;
  reason: string | null;
}

/**
 * Normalizes a Supabase URL by trimming whitespace/newlines and dropping
 * trailing slashes.
 */
export const normalizeCloudUrl = (raw: string | undefined): string =>
  (raw || "").trim().replace(/\/+$/, "");

/**
 * Normalizes a Supabase anon/publishable key by trimming whitespace/newlines.
 * Accepts both sb_publishable_* and legacy JWT (eyJ...) formats.
 */
export const normalizeCloudKey = (raw: string | undefined): string =>
  (raw || "").trim();

export const classifyCloudKey = (key: string): CloudKeyKind => {
  if (!key) {
    return "missing";
  }
  if (key.startsWith("sb_publishable_")) {
    return "publishable";
  }
  if (key.startsWith("eyJ") && key.split(".").length === 3) {
    return "legacy-jwt";
  }
  return "unknown";
};

export const isValidCloudUrl = (url: string): boolean => {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

/**
 * Reads public Supabase client config from Vite env vars.
 * Only VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are allowed here.
 * Never add a service-role or secret key.
 */
export const getCloudConfig = () => {
  const url = normalizeCloudUrl(import.meta.env.VITE_SUPABASE_URL);
  const anonKey = normalizeCloudKey(import.meta.env.VITE_SUPABASE_ANON_KEY);
  return { url, anonKey };
};

export const isCloudEnabled = (): boolean => {
  const { url, anonKey } = getCloudConfig();
  return Boolean(url && anonKey && isValidCloudUrl(url));
};

/**
 * Returns safe, non-secret diagnostics describing whether cloud boards are
 * enabled and why not if disabled.
 */
export const getCloudDiagnostics = (): CloudDiagnostics => {
  const { url, anonKey } = getCloudConfig();
  const urlPresent = Boolean(url);
  const keyPresent = Boolean(anonKey);
  const urlLooksValid = isValidCloudUrl(url);
  const keyKind = classifyCloudKey(anonKey);

  let reason: string | null = null;
  if (!urlPresent && !keyPresent) {
    reason = "missing VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY";
  } else if (!urlPresent) {
    reason = "missing VITE_SUPABASE_URL";
  } else if (!urlLooksValid) {
    reason = "invalid VITE_SUPABASE_URL";
  } else if (!keyPresent) {
    reason = "missing VITE_SUPABASE_ANON_KEY";
  }

  return {
    enabled: urlPresent && keyPresent && urlLooksValid,
    urlPresent,
    keyPresent,
    keyKind,
    urlLooksValid,
    reason,
  };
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

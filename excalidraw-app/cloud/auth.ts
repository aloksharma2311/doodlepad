import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { parseBoardIdFromHash } from "./boards";
import { getSupabaseClient } from "./client";
import { shouldInitializeCloudClient } from "./config";
import type { CloudProfile, CloudWorkspace, OAuthProvider } from "./types";

export const PENDING_BOARD_STORAGE_KEY = "doodlepad-cloud-pending-board-id";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const savePendingBoardId = (boardId: string | null): void => {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (boardId && UUID_REGEX.test(boardId)) {
      window.sessionStorage.setItem(PENDING_BOARD_STORAGE_KEY, boardId);
    } else {
      window.sessionStorage.removeItem(PENDING_BOARD_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
};

/**
 * Reads and immediately clears the pending board UUID stored before OAuth.
 * Returns null if absent or not a valid UUID.
 */
export const consumePendingBoardId = (): string | null => {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(PENDING_BOARD_STORAGE_KEY);
    window.sessionStorage.removeItem(PENDING_BOARD_STORAGE_KEY);
    if (raw && UUID_REGEX.test(raw)) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return null;
};

export const getStoredSession = async (): Promise<Session | null> => {
  if (!shouldInitializeCloudClient()) {
    return null;
  }
  const client = await getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  if (error) {
    throw error;
  }
  return data.session;
};

export const signInWithOAuth = async (
  provider: OAuthProvider,
): Promise<void> => {
  const hashBoardId =
    typeof window !== "undefined"
      ? parseBoardIdFromHash(window.location.hash)
      : null;
  if (hashBoardId) {
    savePendingBoardId(hashBoardId);
  }
  const client = await getSupabaseClient();
  const redirectTo = window.location.origin + window.location.pathname;
  const { error } = await client.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
    },
  });
  if (error) {
    throw error;
  }
};

export const signOutFromCloud = async (): Promise<void> => {
  const client = await getSupabaseClient();
  const { error } = await client.auth.signOut();
  if (error) {
    throw error;
  }
};

export const fetchProfileAndPersonalWorkspace = async (
  client: SupabaseClient,
  userId: string,
): Promise<{
  profile: CloudProfile | null;
  personalWorkspace: CloudWorkspace;
}> => {
  const [profileRes, wsRes] = await Promise.all([
    client
      .from("profiles")
      .select("id, display_name, avatar_url")
      .eq("id", userId)
      .maybeSingle(),
    client
      .from("workspaces")
      .select("id, name, owner_id, is_personal")
      .eq("owner_id", userId)
      .eq("is_personal", true)
      .single(),
  ]);

  if (wsRes.error || !wsRes.data) {
    throw wsRes.error ?? new Error("Personal workspace not found.");
  }

  return {
    profile: (profileRes.data as CloudProfile | null) ?? null,
    personalWorkspace: wsRes.data as CloudWorkspace,
  };
};

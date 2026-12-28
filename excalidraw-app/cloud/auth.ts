import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "./client";
import { shouldInitializeCloudClient } from "./config";
import type { CloudProfile, CloudWorkspace, OAuthProvider } from "./types";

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

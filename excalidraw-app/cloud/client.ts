import type { SupabaseClient } from "@supabase/supabase-js";
import { getCloudConfig, isCloudEnabled } from "./config";

let clientPromise: Promise<SupabaseClient> | null = null;
let cachedClient: SupabaseClient | null = null;

/**
 * Lazily imports @supabase/supabase-js and creates a single PKCE client.
 * Never executes when VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is empty.
 */
export const getSupabaseClient = async (): Promise<SupabaseClient> => {
  if (!isCloudEnabled()) {
    throw new Error("Cloud boards are not configured.");
  }
  if (cachedClient) {
    return cachedClient;
  }
  if (!clientPromise) {
    clientPromise = (async () => {
      const { createClient } = await import("@supabase/supabase-js");
      const { url, anonKey } = getCloudConfig();
      const client = createClient(url, anonKey, {
        auth: {
          flowType: "pkce",
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true,
        },
      });
      cachedClient = client;
      return client;
    })();
  }
  return clientPromise;
};

/**
 * Returns the already-initialized client without triggering lazy loading.
 */
export const getExistingSupabaseClient = (): SupabaseClient | null =>
  cachedClient;

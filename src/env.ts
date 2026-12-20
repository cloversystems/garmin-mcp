import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  /** Garmin Connect Personal API key (Worker secret). */
  GARMIN_API_KEY?: string;
  /** The same secret under the name it was first saved with in the dashboard. */
  Garmin_api_key?: string;
  /** Passphrase the owner types to sign in (Worker secret). */
  AUTH_PASSPHRASE?: string;
  /** Override for tests only. Defaults to Garmin's Personal API. */
  GARMIN_API_BASE?: string;
}

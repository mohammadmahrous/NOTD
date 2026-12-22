import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  DB: D1Database;
  OWNER_PASSWORD_HASH: string;
  /** OAuth state for the MCP connector. */
  OAUTH_KV: KVNamespace;
  /** Injected by OAuthProvider into every handler. */
  OAUTH_PROVIDER: OAuthHelpers;
}

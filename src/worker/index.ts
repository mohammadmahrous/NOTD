// Entry point. OAuthProvider fronts everything: it serves the OAuth endpoints, guards /mcp with
// access tokens, and hands every other request (REST API, login, authorize page) to the Hono app.
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import app from "./app";
import type { Env } from "./env";
import { buildServer } from "./mcp/tools";

const mcp = {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) =>
    createMcpHandler(() => buildServer(env), { route: "/mcp" })(req, env, ctx),
};

// The OAuth resource URL must be absolute, so build the provider for the origin being served
// (localhost in dev, the workers.dev host in production) and reuse it.
const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(origin: string): OAuthProvider<Env> {
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: mcp,
      defaultHandler: { fetch: (req, env, ctx) => app.fetch(req, env, ctx) },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
    });
    providers.set(origin, p);
  }
  return p;
}

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => providerFor(new URL(req.url).origin).fetch(req, env, ctx),
} satisfies ExportedHandler<Env>;

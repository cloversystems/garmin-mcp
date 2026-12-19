/**
 * garmin-mcp: a private, read-only remote MCP server for one person's Garmin data.
 *
 *   /mcp        the MCP endpoint; requires an OAuth access token issued by this Worker
 *   /authorize  the sign-in page (passphrase)
 *   the rest    OAuth discovery, token and client registration, served by the provider
 */
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { handleAuthorize, SCOPE } from "./authorize";
import type { Env } from "./env";
import { createServer } from "./tools";

const DAY = 24 * 60 * 60;

const apiHandler = {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return createMcpHandler(() => createServer(env), { route: "/mcp" })(request, env, ctx);
  },
};

const defaultHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/authorize") return handleAuthorize(request, env);
    if (pathname === "/") {
      return new Response("garmin-mcp: private MCP server. Nothing to see here.\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex" },
      });
    }
    return new Response("Not found", { status: 404 });
  },
};

// The provider needs this Worker's public URL. It is taken from the request, so the same
// code works on workers.dev, a custom domain and `wrangler dev` without configuration.
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler,
      defaultHandler,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: [SCOPE],
      requiredScopes: [SCOPE],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
      accessTokenTTL: 60 * 60,
      // Stay signed in while the connector is used; sign in again after 30 idle days.
      refreshTokenTTL: 30 * DAY,
      refreshTokenIdleTTL: 30 * DAY,
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return providerFor(new URL(request.url).origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

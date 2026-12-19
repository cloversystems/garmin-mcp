/**
 * The sign-in page. Only someone who knows AUTH_PASSPHRASE can approve a connection,
 * so only the owner can obtain a token for /mcp.
 */
import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import type { Env } from "./env";

export const SCOPE = "garmin:read";
const OWNER = "owner";

const MAX_FAILURES = 5;
const WINDOW_SECONDS = 15 * 60;
const FAILURES_KEY = "signin:failures";
const ERROR_COOKIE = "__Host-garmin-mcp-signin-error";

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const PAGE_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 3rem auto; padding: 0 1.25rem; color: #1a1a1a; }
  h1 { font-size: 1.3rem; }
  input[type=password] { width: 100%; box-sizing: border-box; padding: .6rem; font-size: 1rem; margin: .25rem 0 1rem; }
  button { padding: .6rem 1.1rem; font-size: 1rem; margin-right: .5rem; cursor: pointer; }
  .error { color: #a40000; font-weight: 600; }
  .note { color: #555; font-size: .9rem; }
  @media (prefers-color-scheme: dark) { body { background: #161616; color: #eee; } .note { color: #aaa; } .error { color: #ff8a8a; } }
</style>
${body}
</html>`;
}

function message(title: string, text: string, status: number): Response {
  return new Response(shell(title, `<h1>${escape(title)}</h1><p>${escape(text)}</p>`), { status, headers: PAGE_HEADERS });
}

function signInPage(details: ConsentDescription, handle: string, failed: boolean): string {
  const name = escape(details.clientName || "An app");
  const origin = details.clientDomain
    ? `Published by <strong>${escape(details.clientDomain)}</strong>.`
    : "This app registered itself; its name is not verified.";
  return shell(
    "Sign in to Garmin MCP",
    `<h1>Allow ${name} to read your Garmin data?</h1>
<p>${origin} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${details.redirectIsLoopback ? "<p><strong>This sends access to an app on your computer.</strong> Continue only if you just started signing in from it.</p>" : ""}
<p class="note">Read-only: activities, sleep, HRV, heart rate, stress, Body Battery and weight.</p>
${failed ? '<p class="error">That passphrase was not correct.</p>' : ""}
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <label for="passphrase">Passphrase</label>
  <input id="passphrase" type="password" name="passphrase" autocomplete="current-password" autofocus>
  <button name="decision" value="approve">Allow</button>
  <button name="decision" value="deny" formnovalidate>Deny</button>
</form>`,
  );
}

async function sha256(value: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
}

/** Constant-time comparison (hashing first makes the lengths equal). */
export async function passphraseMatches(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}

interface Failures {
  count: number;
  resetAt: number; // seconds since the epoch
}

async function readFailures(env: Env): Promise<Failures> {
  const now = Math.floor(Date.now() / 1000);
  const stored = await env.OAUTH_KV.get<Failures>(FAILURES_KEY, "json");
  return stored && stored.resetAt > now ? stored : { count: 0, resetAt: now + WINDOW_SECONDS };
}

async function recordFailure(env: Env, failures: Failures): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const next = { count: failures.count + 1, resetAt: failures.resetAt };
  await env.OAUTH_KV.put(FAILURES_KEY, JSON.stringify(next), { expirationTtl: Math.max(60, next.resetAt - now) });
}

export async function handleAuthorize(req: Request, env: Env): Promise<Response> {
  if (!env.AUTH_PASSPHRASE || env.AUTH_PASSPHRASE.length < 16) {
    return message("Not configured", "The AUTH_PASSPHRASE secret is missing or shorter than 16 characters, so sign-in is disabled.", 503);
  }
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (req.method === "GET") {
      const request = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      const failed = (req.headers.get("Cookie") ?? "").includes(`${ERROR_COOKIE}=1`);
      for (const [key, value] of Object.entries(PAGE_HEADERS)) consent.headers.set(key, value);
      if (failed) consent.headers.append("Set-Cookie", `${ERROR_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
      return new Response(signInPage(details, consent.handle, failed), { headers: consent.headers });
    }

    if (req.method === "POST") {
      const form = await req.formData();
      const handle = String(form.get("handle") ?? "");
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(req, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }

      const failures = await readFailures(env);
      if (failures.count >= MAX_FAILURES) {
        return message("Too many attempts", "Sign-in is locked for up to 15 minutes after repeated wrong passphrases. Try again later.", 429);
      }
      if (!(await passphraseMatches(String(form.get("passphrase") ?? ""), env.AUTH_PASSPHRASE))) {
        await recordFailure(env, failures);
        // Back to the same authorization request, which shows the form again.
        return new Response(null, {
          status: 303,
          headers: {
            Location: req.url,
            "Set-Cookie": `${ERROR_COOKIE}=1; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=60`,
            "Cache-Control": "no-store",
          },
        });
      }

      const approved = await oauth.approveConsent(req, handle, { scope: [SCOPE] });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: OWNER,
        metadata: {},
        scope: [SCOPE],
        props: { userId: OWNER },
      });
      approved.headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }

    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return Response.redirect(error.redirectTo, 302);
    }
    if (error instanceof AuthorizationError) {
      return message("Sign-in could not continue", `${error.description} Go back to the app and start connecting again.`, 400);
    }
    if (error instanceof CimdFetchError) {
      return message("Sign-in could not continue", "This app could not be verified.", 400);
    }
    throw error;
  }
}

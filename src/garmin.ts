/**
 * Read-only client for the Garmin Connect Personal API.
 * https://developer.garmin.com/gc-developer-program/personal/personal-api
 *
 * The Personal API key is exchanged for a bearer token (a JWT, valid up to 24 hours).
 * Only GET requests are ever sent to data endpoints.
 */
import type { Env } from "./env";

const DEFAULT_BASE = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
const TOKEN_KV_KEY = "garmin:access-token";
/** Get a new token when the cached one has less than this left, as Garmin's own client does. */
const REFRESH_WINDOW_SECONDS = 60 * 60;
const TIMEOUT_MS = 30_000;

export class GarminError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface CachedToken {
  token: string;
  expiresAt: number; // seconds since the epoch
}

let memoryToken: CachedToken | undefined;

/** For tests. */
export function clearTokenCache(): void {
  memoryToken = undefined;
}

export function jwtExpiration(jwt: string): number {
  try {
    const payload = jwt.split(".")[1];
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const exp = Number(JSON.parse(json).exp);
    if (!Number.isFinite(exp)) throw new Error("no exp");
    return exp;
  } catch {
    throw new GarminError("Garmin's token endpoint did not return a token with an expiry.");
  }
}

const usable = (t: CachedToken | undefined | null): t is CachedToken =>
  !!t && t.expiresAt - Date.now() / 1000 > REFRESH_WINDOW_SECONDS;

async function getToken(env: Env, forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    if (usable(memoryToken)) return memoryToken.token;
    const stored = await env.OAUTH_KV.get<CachedToken>(TOKEN_KV_KEY, "json");
    if (usable(stored)) {
      memoryToken = stored;
      return stored.token;
    }
  }
  const apiKey = (env.GARMIN_API_KEY ?? env.Garmin_api_key ?? "").trim();
  if (!apiKey) {
    throw new GarminError("The GARMIN_API_KEY secret is not set on this Worker.");
  }
  const base = env.GARMIN_API_BASE ?? DEFAULT_BASE;
  const response = await fetch(base + TOKEN_PATH, {
    method: "POST",
    headers: { Accept: "*/*", Authorization: `ApiKey ${apiKey}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const hint =
      response.status === 401 || response.status === 403
        ? " The Personal API key was rejected: it may have expired or been deleted. Create a new one in Garmin Connect and update the GARMIN_API_KEY secret."
        : "";
    throw new GarminError(`Garmin token request failed with HTTP ${response.status}.${hint}`, response.status);
  }
  const token = (await response.text()).trim();
  const fresh: CachedToken = { token, expiresAt: jwtExpiration(token) };
  memoryToken = fresh;
  const ttl = Math.floor(fresh.expiresAt - Date.now() / 1000);
  if (ttl > 60) {
    await env.OAUTH_KV.put(TOKEN_KV_KEY, JSON.stringify(fresh), { expirationTtl: ttl });
  }
  return token;
}

export type Query = Record<string, string | number | boolean | undefined>;

/** GET a Personal API path and return the decoded JSON (null when there is no content). */
export async function garminGet(env: Env, path: string, query: Query = {}): Promise<unknown> {
  const url = new URL((env.GARMIN_API_BASE ?? DEFAULT_BASE) + path);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const send = async (token: string) =>
    fetch(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  let response = await send(await getToken(env));
  if (response.status === 401) {
    // The cached token may have been invalidated early; try once with a new one.
    response = await send(await getToken(env, true));
  }
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw new GarminError(
      `Garmin returned HTTP ${response.status} for ${path}${body ? `: ${body}` : ""}`,
      response.status,
    );
  }
  const text = await response.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new GarminError(`Garmin returned a non-JSON response for ${path}.`);
  }
}

/** Split an inclusive date range into windows of at most `maxDays` days. */
export function splitRange(start: string, end: string, maxDays: number): Array<{ start: string; end: string }> {
  const day = 86_400_000;
  const first = Date.parse(`${start}T00:00:00Z`);
  const last = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(first) || Number.isNaN(last)) throw new GarminError("Dates must be real calendar dates (YYYY-MM-DD).");
  if (last < first) throw new GarminError("end_date must not be before start_date.");
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const windows: Array<{ start: string; end: string }> = [];
  for (let from = first; from <= last; from += maxDays * day) {
    windows.push({ start: iso(from), end: iso(Math.min(from + (maxDays - 1) * day, last)) });
  }
  return windows;
}

const CHECK_FAILED_KEY = "garmin:key-check-failed";

/**
 * Whether the Garmin key is set and Garmin accepts it. Used by the public setup page, so a
 * failure is remembered for a minute to keep that page from hammering Garmin.
 */
export async function checkGarminKey(env: Env): Promise<"ok" | "missing" | "rejected" | "unreachable"> {
  if (!(env.GARMIN_API_KEY ?? env.Garmin_api_key ?? "").trim()) return "missing";
  const recent = await env.OAUTH_KV.get(CHECK_FAILED_KEY);
  if (recent === "rejected" || recent === "unreachable") return recent;
  try {
    await getToken(env);
    return "ok";
  } catch (error) {
    const status = error instanceof GarminError ? error.status : undefined;
    const result = status === 401 || status === 403 ? "rejected" : "unreachable";
    await env.OAUTH_KV.put(CHECK_FAILED_KEY, result, { expirationTtl: 60 });
    return result;
  }
}

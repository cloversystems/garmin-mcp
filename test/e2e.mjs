// End-to-end check of the OAuth sign-in and the MCP tools against `wrangler dev`.
// Usage: node test/e2e.mjs [base-url]   (expects test/mock-garmin.mjs and wrangler dev to be running)
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

const BASE = process.argv[2] ?? "http://localhost:8787";
const PASSPHRASE = "local-test-passphrase-123";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const step = (name) => console.log(`ok  ${name}`);

const rpc = async (token, body) => {
  const r = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text.startsWith("event:") || text.startsWith("data:") ? text.split("data: ")[1] : text);
  } catch {}
  return { status: r.status, headers: r.headers, text, json };
};
const cookiesOf = (r) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

// 1. No token: refused, and pointed at the metadata.
const anon = await rpc(null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
assert.equal(anon.status, 401);
assert.match(anon.headers.get("www-authenticate") ?? "", /resource_metadata/);
const junk = await rpc("not-a-real-token", { jsonrpc: "2.0", id: 1, method: "tools/list" });
assert.equal(junk.status, 401);
step("unauthenticated and bad-token requests get 401");

// 2. Discovery.
const prm = await (await fetch(`${BASE}/.well-known/oauth-protected-resource/mcp`)).json();
assert.equal(prm.resource, `${BASE}/mcp`);
const asm = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
assert.ok(asm.authorization_endpoint && asm.token_endpoint && asm.registration_endpoint);
step("discovery metadata");

// 2b. Setup page: status and the connector address, no secrets.
const setup = await (await fetch(`${BASE}/`)).text();
assert.match(setup, /connector is ready/);
assert.ok(setup.includes(`${BASE}/mcp`));
assert.ok(!setup.includes(PASSPHRASE) && !setup.includes("test-key"));
step("setup page reports ready and shows the address");

// 3. Register a client, as Claude does.
const reg = await (
  await fetch(asm.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }),
  })
).json();
assert.ok(reg.client_id, JSON.stringify(reg));
step("client registration");

// 4. Authorization request -> sign-in page.
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const authUrl = new URL(asm.authorization_endpoint);
authUrl.search = new URLSearchParams({
  response_type: "code",
  client_id: reg.client_id,
  redirect_uri: REDIRECT,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "xyz",
  scope: "garmin:read",
  resource: `${BASE}/mcp`,
}).toString();

const openPage = async (extraCookie = "") => {
  const page = await fetch(authUrl, { headers: extraCookie ? { Cookie: extraCookie } : {} });
  const html = await page.text();
  assert.equal(page.status, 200, html);
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  assert.ok(handle, "handle in page");
  return { html, handle, cookie: cookiesOf(page) };
};
const submit = (page, fields) =>
  fetch(authUrl, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: page.cookie, Origin: BASE },
    body: new URLSearchParams({ handle: page.handle, ...fields }),
  });

let page = await openPage();
assert.match(page.html, /Passphrase/);
assert.match(page.html, /claude\.ai/);
step("sign-in page shows client and redirect host");

// 5. Wrong passphrase: no code, back to the form with an error.
const wrong = await submit(page, { decision: "approve", passphrase: "nope" });
assert.equal(wrong.status, 303);
assert.ok(!(wrong.headers.get("location") ?? "").includes("code="));
const retry = await openPage(cookiesOf(wrong));
assert.match(retry.html, /not correct/);
step("wrong passphrase is refused");

// 6. Missing passphrase is refused too.
const empty = await submit(retry, { decision: "approve" });
assert.equal(empty.status, 303);
step("empty passphrase is refused");

// 7. Right passphrase -> code -> token.
page = await openPage();
const good = await submit(page, { decision: "approve", passphrase: PASSPHRASE });
assert.equal(good.status, 302, await good.text());
const back = new URL(good.headers.get("location"));
assert.equal(back.origin + back.pathname, REDIRECT);
assert.equal(back.searchParams.get("state"), "xyz");
const code = back.searchParams.get("code");
assert.ok(code);
const tokenRes = await fetch(asm.token_endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: reg.client_id, code_verifier: verifier, resource: `${BASE}/mcp` }),
});
const tokens = await tokenRes.json();
assert.ok(tokens.access_token && tokens.refresh_token, JSON.stringify(tokens));
step("right passphrase issues tokens");

// 8. A consent handle from one browser can't be used without its cookie.
const stolen = await openPage();
const noCookie = await fetch(authUrl, {
  method: "POST",
  redirect: "manual",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ handle: stolen.handle, decision: "approve", passphrase: PASSPHRASE }),
});
assert.equal(noCookie.status, 400);
step("form cannot be submitted from another browser");

// 9. MCP.
const init = await rpc(tokens.access_token, {
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } },
});
assert.equal(init.status, 200, init.text);
assert.equal(init.json.result.serverInfo.name, "garmin-mcp");
const list = await rpc(tokens.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
const names = list.json.result.tools.map((t) => t.name).sort();
console.log("    tools:", names.join(", "));
assert.equal(names.length, 11);
assert.ok(list.json.result.tools.every((t) => t.annotations?.readOnlyHint === true));
step("initialize and tools/list (all tools read-only)");

const call = async (name, args) => {
  const r = await rpc(tokens.access_token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } });
  assert.equal(r.status, 200, r.text);
  return r.json.result;
};
const one = (r) => JSON.parse(r.content[0].text);

const acts = one(await call("garmin_list_activities", { start_date: "2026-12-01", limit: 5 }));
assert.equal(acts.path, "/activitylist-service/activities/search/activities");
assert.deepEqual(acts.query, { start: "0", limit: "5", startDate: "2026-12-01" });
assert.equal(one(await call("garmin_get_activity", { activity_id: 123 })).path, "/activity-service/activity/123");
assert.deepEqual(one(await call("garmin_get_sleep", { date: "2026-12-18" })).query, { date: "2026-12-18" });
assert.equal(one(await call("garmin_get_hrv", { date: "2026-12-18" })).path, "/hrv-service/hrv/2026-12-18");
assert.match((await call("garmin_get_hrv", { date: "2026-01-01" })).content[0].text, /No data/);
assert.equal(one(await call("garmin_get_heart_rate", { date: "2026-12-18" })).path, "/wellness-service/wellness/dailyHeartRate");
assert.equal(one(await call("garmin_get_stress", { start_date: "2026-12-01", end_date: "2026-12-07" })).path, "/usersummary-service/stats/stress/daily/2026-12-01/2026-12-07");
assert.equal(one(await call("garmin_get_body_battery", { start_date: "2026-12-01", end_date: "2026-12-07" })).query.startDate, "2026-12-01");
assert.equal(one(await call("garmin_get_weight", { start_date: "2026-12-01", end_date: "2026-12-07" })).query.includeAll, "true");
assert.equal(one(await call("garmin_get_daily_summaries", { start_date: "2026-12-01", end_date: "2026-12-07" })).path, "/usersummary-service/v2/dailysummaries");
assert.equal(one(await call("garmin_get_sleep_summaries", { start_date: "2026-12-01", end_date: "2026-12-07" })).path, "/sleep-service/sleep/dailySleepSummariesByDate");
step("every tool reaches the right Garmin endpoint");

const long = one(await call("garmin_get_hrv_summaries", { start_date: "2026-10-01", end_date: "2026-12-10" }));
assert.equal(long.length, 3);
assert.deepEqual([long[0].start_date, long[0].end_date, long[2].end_date], ["2026-10-01", "2026-10-28", "2026-12-10"]);
step("long ranges are split into 28-day requests");

const badDate = await call("garmin_get_sleep", { date: "yesterday" });
assert.ok(badDate.isError, JSON.stringify(badDate));
const backwards = await call("garmin_get_stress", { start_date: "2026-12-07", end_date: "2026-12-01" });
assert.ok(backwards.isError);
const tooLong = await call("garmin_get_stress", { start_date: "2024-01-01", end_date: "2026-12-01" });
assert.ok(tooLong.isError);
step("bad dates and oversized ranges are rejected");

const seen = await (await fetch("http://127.0.0.1:8799/__seen")).json();
assert.equal(seen.tokenRequests, 1, "Garmin token is cached (setup page and tools share it)");
step("Garmin token exchanged once and reused");

// 10. Refresh works; lockout after repeated failures.
const refreshed = await (
  await fetch(asm.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: reg.client_id }),
  })
).json();
assert.ok(refreshed.access_token);
step("refresh token");

let last;
for (let i = 0; i < 6; i++) last = await submit(await openPage(), { decision: "approve", passphrase: "guess" + i });
assert.equal(last.status, 429);
const locked = await submit(await openPage(), { decision: "approve", passphrase: PASSPHRASE });
assert.equal(locked.status, 429);
step("sign-in locks after repeated wrong passphrases");

console.log("\nAll checks passed.");

/**
 * The setup page at "/". It tells the person who deployed this copy whether the two secrets
 * are in place and gives them the address to paste into their AI app. It shows no health data and
 * no secret values, so it is safe to leave public.
 */
import type { Env } from "./env";
import { checkGarminKey } from "./garmin";

const row = (ok: boolean, title: string, detail: string) =>
  `<li class="${ok ? "ok" : "bad"}"><span class="mark">${ok ? "✓" : "✗"}</span><div><strong>${title}</strong><br><span class="note">${detail}</span></div></li>`;

export async function handleSetup(request: Request, env: Env): Promise<Response> {
  const address = `${new URL(request.url).origin}/mcp`;
  const passphraseOk = (env.AUTH_PASSPHRASE ?? "").length >= 16;
  const garmin = await checkGarminKey(env);
  const fix = "Fix it in the Cloudflare dashboard: Workers &amp; Pages → this Worker → Settings → Variables and Secrets.";

  const passphraseRow = row(
    passphraseOk,
    "Passphrase",
    passphraseOk
      ? "Set. You'll type it when you connect Claude."
      : `<code>AUTH_PASSPHRASE</code> is missing or shorter than 16 characters. ${fix}`,
  );
  const garminDetail = {
    ok: "Set, and Garmin accepted it.",
    missing: `<code>GARMIN_API_KEY</code> is not set. ${fix}`,
    rejected: `Garmin rejected the key. It may be mistyped, expired or deleted. Create a new key in Garmin Connect and replace <code>GARMIN_API_KEY</code>. ${fix} Then wait a minute and reload this page.`,
    unreachable: "The key is set, but Garmin could not be reached just now. Wait a minute and reload this page.",
  }[garmin];
  const ready = passphraseOk && garmin === "ok";

  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Garmin connector setup</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 30rem; margin: 2.5rem auto; padding: 0 1.25rem; color: #1a1a1a; }
  h1 { font-size: 1.35rem; } h2 { font-size: 1.05rem; margin-top: 2rem; }
  ul { list-style: none; padding: 0; } li { display: flex; gap: .75rem; margin: 1rem 0; }
  .mark { font-weight: 700; font-size: 1.2rem; } .ok .mark { color: #177a2e; } .bad .mark { color: #a40000; }
  .note { color: #555; font-size: .92rem; }
  .address { display: block; padding: .75rem; background: #f0f0f0; border-radius: .4rem; word-break: break-all; font: 14px ui-monospace, monospace; }
  button { margin-top: .6rem; padding: .6rem 1.1rem; font-size: 1rem; cursor: pointer; }
  ol { padding-left: 1.2rem; } .apps { list-style: disc; padding-left: 1.2rem; } .apps li { display: list-item; margin: .3rem 0; }
  @media (prefers-color-scheme: dark) { body { background: #161616; color: #eee; } .note { color: #aaa; } .address { background: #2a2a2a; } .ok .mark { color: #6fd487; } .bad .mark { color: #ff8a8a; } }
</style>
<h1>${ready ? "Your Garmin connector is ready" : "Your Garmin connector needs attention"}</h1>
<ul>
${passphraseRow}
${row(garmin === "ok", "Garmin key", garminDetail)}
</ul>
<h2>Your connector address</h2>
<code class="address" id="address">${address}</code>
<button id="copy" type="button">Copy address</button>
<h2>Add it to your AI app</h2>
<ol>
  <li>Add the address as a custom connector:
    <ul class="apps">
      <li><strong>Claude:</strong> Settings → Connectors → Add custom connector.</li>
      <li><strong>ChatGPT</strong> (in a browser): chatgpt.com/plugins → + → Add custom MCP server → OAuth.</li>
      <li><strong>Grok:</strong> grok.com/connectors → New Connector → Custom.</li>
    </ul>
  </li>
  <li>When the sign-in page opens, type your passphrase and tap <strong>Allow</strong>.</li>
  <li>Ask: <em>How did I sleep last night, according to my Garmin?</em></li>
</ol>
<p class="note">This page shows no health data and no secrets. Only someone with your passphrase can connect.</p>
<script>
  document.getElementById("copy").addEventListener("click", async (event) => {
    await navigator.clipboard.writeText(document.getElementById("address").textContent);
    event.target.textContent = "Copied";
  });
</script>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

# garmin-mcp

A private, read-only remote MCP server for your own Garmin data, running as a Cloudflare Worker.

**Just want to use it? Follow the step-by-step guide in [SETUP.md](SETUP.md).** No coding needed.

It calls Garmin's official [Connect Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api)
with your own Personal API key. It speaks the open Model Context Protocol (MCP), so it works with any AI app
that accepts a remote MCP server with OAuth sign-in: Claude, ChatGPT, Grok and others.

- **Read-only.** The Worker only sends `GET` requests to Garmin's data endpoints. The Personal API has no write access anyway.
- **Private.** `/mcp` requires an OAuth access token, and tokens are only issued after typing a passphrase on the sign-in page.
- **No health data is stored.** Data goes Garmin → Worker → your AI app and is not written anywhere by the Worker. Request logging is off.
- **No secrets in the repo.** The Garmin key and the passphrase are Worker secrets. The Garmin account password is never used.

## Tools

| Tool | Data |
| --- | --- |
| `garmin_list_activities` | Activity search, newest first |
| `garmin_get_activity` | One activity in detail |
| `garmin_get_sleep` / `garmin_get_sleep_summaries` | One night in detail / nightly summaries for a range |
| `garmin_get_hrv` / `garmin_get_hrv_summaries` | One night's HRV / daily HRV for a range |
| `garmin_get_heart_rate` | All-day heart rate for one day |
| `garmin_get_stress` | Daily stress for a range |
| `garmin_get_body_battery` | Daily Body Battery for a range |
| `garmin_get_weight` | Weight measurements for a range |
| `garmin_get_daily_summaries` | Per-day overview (steps, resting HR, stress, Body Battery…) |

Ranges of up to 366 days are accepted and fetched from Garmin 28 days at a time.

## What is stored, and where

Everything lives in one KV namespace (`OAUTH_KV`) in the Cloudflare account the Worker is deployed to:

- OAuth client registrations and grants; access and refresh tokens as hashes only
- a counter of failed sign-in attempts (sign-in locks for up to 15 minutes after 5 wrong passphrases)
- the current Garmin access token (expires within 24 hours), so the key isn't exchanged on every request

## Deploy

The simplest way is the button in [SETUP.md](SETUP.md), which asks for the two secrets and deploys a copy
to your own Cloudflare account. To deploy from the command line instead:

Needs a Cloudflare API token with **Workers Scripts: Edit** and **Workers KV Storage: Edit**.

```sh
npm install
export CLOUDFLARE_API_TOKEN=...   CLOUDFLARE_ACCOUNT_ID=...
npx wrangler deploy                       # creates the KV namespace on first run
npx wrangler secret put GARMIN_API_KEY    # from connect.garmin.com → Settings → Personal API Key
npx wrangler secret put AUTH_PASSPHRASE   # 16+ characters; what you type to sign in
```

Secrets can also be set in the Cloudflare dashboard: Workers → garmin-mcp → Settings → Variables and Secrets.

## Connect an AI app

The connector address is `https://garmin-mcp.<your-subdomain>.workers.dev/mcp` (the Worker's home page shows
it with a copy button). Each app opens the sign-in page; type the passphrase and choose Allow. You stay signed
in while the connector is in use and are asked again after 30 days without use.

| App | Where to add it | Notes |
| --- | --- | --- |
| Claude | Settings → Connectors → Add custom connector | The app this was built for |
| ChatGPT | chatgpt.com/plugins → + → Add custom MCP server → OAuth | Web only. Not yet tested. OpenAI lists Pro, Business, Enterprise and Edu |
| Grok | grok.com/connectors → New Connector → Custom | Not yet tested. xAI says available to all users |

Step-by-step versions are in [SETUP.md](SETUP.md).

## Upkeep

- **Garmin keys expire** (30 days to a year, chosen when the key is created). When tools start reporting that the
  key was rejected, create a new key and run `npx wrangler secret put GARMIN_API_KEY` again.
- **To sign everything out**, change `AUTH_PASSPHRASE` and delete the keys in the KV namespace.

## Develop and test

```sh
printf 'GARMIN_API_KEY=test-key\nAUTH_PASSPHRASE=local-test-passphrase-123\nGARMIN_API_BASE=http://127.0.0.1:8799\n' > .dev.vars
npm run test:mock &     # stand-in for Garmin's API
npm run dev &
npm run test:e2e        # OAuth sign-in, every tool, lockout
```

`.dev.vars` is git-ignored. `GARMIN_API_BASE` exists for this test only; leave it unset in production.

## Disclaimer

This is an independent project. It is not made by, affiliated with or endorsed by Garmin; "Garmin" and
"Body Battery" are trademarks of Garmin Ltd. or its subsidiaries. It is not a medical device and nothing
it returns is medical advice. You run your own copy on your own accounts, with your own Garmin key, at
your own risk, and you are responsible for following Garmin's and Cloudflare's terms.

## License

[MIT](LICENSE). Provided as is, with no warranty.

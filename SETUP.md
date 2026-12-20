# Set up your own Garmin connector for your AI assistant

This gives your AI assistant (Claude, ChatGPT, Grok and others) read-only access to **your own** Garmin data: activities, sleep, HRV, heart rate,
stress, Body Battery and weight. You run your own private copy. Nobody else, including whoever
sent you this guide, can see your data, and you can't see theirs.

It takes about 10 minutes. It's free. You don't need to write or read any code.

## What you need before you start

- A Garmin watch and a Garmin Connect account (the one your watch syncs to).
- An AI app that allows custom connectors: Claude, ChatGPT or Grok (see Step 4 for which plans).
- A free **Cloudflare** account. This is where your private copy runs. You can create it during Step 2.
- A free **GitHub** account. Cloudflare saves your copy of the code there. You can create it during Step 2.
- A password manager or a notes app, to save two things you'll create along the way.

A computer is easiest. A phone works too, but the Cloudflare pages are small on a phone screen.

---

## Step 1: Get your Garmin key

Your Garmin key lets your copy read your Garmin data. It can only read; it can't change anything,
and it is not your Garmin password.

1. Open **https://connect.garmin.com/app/settings/personalApiToken** in a browser and sign in to Garmin Connect.
2. Tap **Create Key**.
3. Read and accept the terms.
4. Choose how long the key should last. **1 year** means the least upkeep.
5. Tap **Create**.
6. **Copy the key now and save it** in your password manager or notes. Garmin shows it only this once.
7. Tap **Done**.

> Treat this key like a password. Don't text it, email it or post it anywhere.

## Step 2: Make up a passphrase

Think of a passphrase that is **at least 16 characters** long, for example four or five random words.
Save it next to your Garmin key. You'll type it in Step 3 and again in Step 4.

This passphrase is what stops anyone else from connecting to your copy.

## Step 3: Create your copy

1. Tap this button:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cloversystems/garmin-mcp)

2. Sign in to Cloudflare, or create a free account if you don't have one.
3. When asked, connect your GitHub account (or create one), and allow Cloudflare to create a repository in it.
   If it offers a choice, make the new repository **private**.
4. On the setup page you'll see two boxes to fill in:
   - **GARMIN_API_KEY**: paste the Garmin key from Step 1.
   - **AUTH_PASSPHRASE**: type the passphrase from Step 2.
5. Leave everything else as it is and tap **Create and deploy**.
6. Wait a minute or two until it says the deployment succeeded.
7. Open your copy's web address. Cloudflare shows it once the deployment finishes (tap **Visit**, or
   the link ending in `workers.dev`). It looks like this:

   `https://garmin-mcp.YOUR-NAME.workers.dev`

   If Cloudflare asks you to choose a "workers.dev subdomain" along the way, pick any short name; that
   becomes the `YOUR-NAME` part.

8. You should see a page titled **"Your Garmin connector is ready"** with two green ticks.
   Tap **Copy address**. That is your **connector address** (it ends in `/mcp`).

   If the page shows a red ✗ instead, it tells you exactly what to fix.

## Step 4: Add it to your AI app

Your connector uses an open standard called MCP, so it isn't tied to one AI app. Pick the app you use.
In every case you'll paste the connector address you copied in Step 3, then type your passphrase from
Step 2 on the sign-in page and tap **Allow**.

### Claude

1. In Claude, open **Settings**, then **Connectors**.
   (If you don't see this in the phone app, open https://claude.ai in a browser instead.)
2. Choose **Add custom connector**.
3. Name it `Garmin` and paste your connector address.
4. Tap **Add**, then **Connect**.
5. Type your passphrase and tap **Allow**.

### ChatGPT (not yet tested with this connector)

This has to be done in a web browser, not the phone app. OpenAI's help pages list custom connectors
for Pro, Business, Enterprise and Edu plans; on Business, Enterprise and Edu an admin may have to add it.
If you don't see the option below, your plan doesn't offer it.

1. Open **https://chatgpt.com/plugins** in a browser.
2. Select the **+** button, then **Add custom MCP server**.
3. Name it `Garmin`. Under **Connection**, paste your connector address.
4. For authentication, choose **OAuth**.
5. Read the warning, tick **I understand and want to continue**, then select **Create as a plugin**.
6. Type your passphrase and tap **Allow** when the sign-in page opens.
7. Install the plugin. In a new chat, type `@` and pick `Garmin`, then ask your question.

### Grok (not yet tested with this connector)

xAI's help pages say connectors are available to all Grok users. On Grok Business and Enterprise, a
team admin has to add it first.

1. Open **https://grok.com/connectors** and sign in.
2. Select **New Connector**, then **Custom**.
3. Paste your connector address.
4. Type your passphrase and tap **Allow** when the sign-in page opens.

### Other AI apps

Any app that lets you add a "remote MCP server" or "custom connector" with a sign-in should work the
same way: paste the connector address, then sign in with your passphrase.

## Step 5: Try it

Start a new chat and ask:

> How did I sleep last night, according to my Garmin?

If it answers with your sleep data, you're done.

---

## If something goes wrong

First, open your copy's web address again. The page there checks both secrets and tells you what to fix.

| What you see | What to do |
| --- | --- |
| Sign-in page says **"Not configured"** | The passphrase is missing or shorter than 16 characters. Fix it using "Changing a secret" below. |
| **"That passphrase was not correct"** | Type it again carefully. After 5 wrong tries, sign-in locks for 15 minutes. |
| Your AI app says the **Garmin key was rejected** | The key was mistyped or has expired. Create a new one (Step 1) and replace it using "Changing a secret" below. |
| It says there is **no data** for a day | Sync your watch in the Garmin Connect app, then ask again. |

### Changing a secret

1. Go to **https://dash.cloudflare.com** and sign in.
2. Open **Workers & Pages**, then tap **garmin-mcp**.
3. Open **Settings**, then **Variables and Secrets**.
4. Edit `GARMIN_API_KEY` or `AUTH_PASSPHRASE`, enter the new value, and save.
   Keep the names exactly as written, in capital letters.

## Upkeep

- **Your Garmin key expires** on the date you chose. Garmin emails you about a week before. When that
  happens, create a new key (Step 1) and replace the old one ("Changing a secret" above).
- **Your AI app asks for your passphrase again** if you haven't used the connector for 30 days.

## To remove everything

1. In your AI app: remove the Garmin connector (in Claude: Settings → Connectors).
2. In Cloudflare: Workers & Pages → garmin-mcp → Settings → delete the Worker.
3. In Garmin Connect: delete the key on the Personal API Key page.

## Good to know

- **It's read-only.** It can't change, add or delete anything in your Garmin account.
- **Your health data isn't stored.** It passes from Garmin, through your copy, to your AI app when you ask a question.
- **One copy per person.** Garmin's terms say a personal key is for your own use only, so don't connect
  other people to your copy. Send them this guide instead.

## Disclaimer

This is an independent, free project. It is not made by, affiliated with or endorsed by Garmin. It is not
a medical device, and nothing an AI assistant tells you from this data is medical advice; talk to a doctor about
health concerns. You run your own copy on your own accounts at your own risk, and the code comes as is,
with no warranty (see [LICENSE](LICENSE)).

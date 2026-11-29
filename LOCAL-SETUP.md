# Bot Light on your own computer

Install, sign in, and connect to Grok Bot, on Windows, macOS or Linux. About ten minutes.

---

## 1. What you need

| | Version | Check with |
|---|---|---|
| **Node.js** | 22.16 or newer (24+ recommended). Bot Light uses Node's built-in SQLite, so nothing gets compiled. | `node -v` |
| **Git** | any | `git --version` |

Optional, only for the harnesses you want to use:

| Harness | You need | Sign in once with |
|---|---|---|
| Codex | ChatGPT Plus/Pro + the Codex CLI | `codex login` |
| Claude Code | Claude Pro/Max + the Claude Code CLI | `claude setup-token` (see §4) |
| Pi | the Pi CLI | its own sign-in |
| DeepSeek Harness, OpenCode | `dsh` / `opencode` on your PATH | their own |

The **adapters** that connect Bot Light to Codex, Claude Code and Pi (`codex-acp`,
`claude-agent-acp`, `pi-acp`) come with `npm install`. You don't install them yourself.

---

## 2. Install

**Windows (PowerShell)**

```powershell
git clone https://github.com/GustheTrader/bot-light
cd bot-light
npm install
npm run build
```

**macOS / Linux**

```bash
git clone https://github.com/GustheTrader/bot-light
cd bot-light
npm install && npm run build
```

> **Windows tip:** clone into a short path such as `C:\bot-light` or `C:\Users\you\bot-light`.
> Windows can't start a program whose full path is 260 characters or longer, and the Codex program
> sits deep inside `node_modules`. Bot Light works around this by using the Codex installed on your
> PATH. A short path avoids the problem altogether.

---

## 3. Start it

Pick a folder for Bot Light's data (conversations, keys, the access token). The default,
`/root/grokbot-lite`, is for the Linux server, so set your own:

**Windows (PowerShell)**

```powershell
$env:BL_DATA_DIR = "$HOME\.bot-light"
npm start
```

**macOS / Linux**

```bash
BL_DATA_DIR="$HOME/.bot-light" npm start
```

It prints a line like:

```
[bot-light] open http://127.0.0.1:8811/?token=3f9c…
```

Open that link. The token is saved in your browser, so after the first visit
`http://127.0.0.1:8811/` is enough. The token is also in `<data folder>/token`. Delete that file
and restart to get a new one; the old link stops working.

**First screen:** press **Start the demo bot** and say hello. It answers with no account, key or
internet, which shows the app works before you connect anything.

Stop the server with `Ctrl+C`. Other settings: `PORT` (default `8811`). The full list is in [README.md](README.md#config).

---

## 4. Connect a harness (real answers)

The right panel has **Engine** (the open bot's harness and model) and **New bot**. Pick a harness,
pick a model, and press **Test** to check it can reach the harness. The footer on the left shows
which harnesses this computer has.

### Codex (ChatGPT plan)

```powershell
codex login
```

Then make a bot with harness **Codex**. Its model list comes from your plan.

### Claude Code (Claude plan)

On Windows, Claude Code keeps its login where the adapter can't read it, so give Bot Light a
token instead (this works on macOS and Linux too):

```powershell
claude setup-token
```

Copy the token it prints, then in Bot Light open **Setup → Claude plan token → paste → Save**.
The next turn uses it, with no restart.

### Pay-per-token keys instead

**Setup** also takes an OpenRouter, Ollama Cloud, DeepSeek, Anthropic or OpenAI key. Keys are
stored in `<data folder>/secrets.json`, never in git, and the panel only ever shows the last four
characters.

---

## 5. Connect Grok Bot (the bridge)

**Grok Bot is the coordinator; Bot Light bots are its workers and coders.** Grok Bot plans the
work and sends a Bot Light bot a **job**. The job runs on that bot's harness like a typed message,
and the result goes back to Grok Bot. The bridge is **off** until you set the variables below. It
listens on its own port and only accepts connections from the same computer.

### 5a. Make a bridge key

Grok Bot sends this key; Bot Light keeps only its SHA-256 hash.

```powershell
node -e "const c=require('crypto');const k=c.randomBytes(30).toString('base64url');console.log('KEY  (give to Grok Bot):',k);console.log('HASH (give to Bot Light):',c.createHash('sha256').update(k).digest('hex'))"
```

Save the **hash** in a file, for example `$HOME\.bot-light\grok-key.sha256`. Give the **key** to Grok Bot.

### 5b. Allow your workers

Make one bot per role (e.g. a Codex coder, a Claude Code reviewer), then list their ids,
comma-separated, in `GROK_INTEGRATION_BOT_IDS`. Find each bot's id in the right panel (Engine card, status line: `bot_…`).

### 5c. Start with the bridge on

**Windows (PowerShell)**

```powershell
$env:BL_DATA_DIR = "$HOME\.bot-light"
$env:GROK_BRIDGE_PORT = "8812"
$env:GROK_INTEGRATION_KEY_SHA256_FILE = "$HOME\.bot-light\grok-key.sha256"
$env:GROK_INTEGRATION_BOT_IDS = "bot_xxxxxxxxxxxx"
npm start
```

**macOS / Linux**

```bash
BL_DATA_DIR="$HOME/.bot-light" \
GROK_BRIDGE_PORT=8812 \
GROK_INTEGRATION_KEY_SHA256_FILE="$HOME/.bot-light/grok-key.sha256" \
GROK_INTEGRATION_BOT_IDS=bot_xxxxxxxxxxxx \
npm start
```

The log says `[grok bridge] listening on 127.0.0.1:8812`, and the **Grok bridge** card in the
right panel turns green.

### 5d. Send a test job

**Windows (PowerShell)**

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8812/api/integrations/grok/jobs `
  -Headers @{ Authorization = "Bearer YOUR_KEY" } -ContentType "application/json" `
  -Body (@{ botId = "bot_xxxxxxxxxxxx"; title = "Hello"; brief = "Say hi."; sourceRef = "test-1" } | ConvertTo-Json)
```

**macOS / Linux**

```bash
curl -X POST http://127.0.0.1:8812/api/integrations/grok/jobs \
  -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \
  -d '{"botId":"bot_xxxxxxxxxxxx","title":"Hello","brief":"Say hi.","sourceRef":"test-1"}'
```

You get back `{"jobId": …}`. The job appears in the bot's chat and on the Grok bridge card.
Check it with `GET /api/integrations/grok/jobs/<jobId>` (same `Authorization` header).
Sending the same `sourceRef` again returns the same job instead of running it twice.

### 5e. Replies to Grok Bot

Replies wait in an outbox until delivery is on:

| var | meaning |
|---|---|
| `GROK_CALLBACK_ENABLED=1` | deliver replies |
| `GROK_NOTIFY_PATH` | the program that hands a reply to Grok Bot (default `/usr/local/bin/thoth-notify`, as in Bot HQ). It's called with the reply and a task id and must print a `2xx` status |

Without a notify program on your computer, leave delivery off. Replies stay queued, and Grok Bot
can read results with `GET …/jobs/<jobId>`.

### Grok Bot on another machine

The bridge only accepts connections from the same computer. If Grok Bot runs elsewhere (such as
your Zo server), either run Bot Light on that machine, or forward the port over SSH so Grok Bot
reaches it locally:

```bash
# on the Grok Bot machine: its 127.0.0.1:8812 reaches Bot Light's bridge on your computer
ssh -R 8812:127.0.0.1:8812 you@grok-bot-host
```

Don't set `GROK_BRIDGE_ALLOW_NONLOOPBACK=1` unless you understand that it exposes the bridge
beyond your computer.

---

## 6. If something goes wrong

| You see | Why | Fix |
|---|---|---|
| "Bot Light is locked" | opened without the token | use the `?token=…` link from the start-up line |
| `EADDRINUSE` on start | an old Bot Light is still running | close it, or on Windows `Get-NetTCPConnection -LocalPort 8811` → `Stop-Process -Id <pid>` |
| Codex: `spawn … codex.exe ENOENT` | install path is too long, and no Codex on PATH | install the Codex CLI, set `CODEX_PATH`, or clone to a shorter path |
| Claude Code: `Authentication required` | no usable token | `claude setup-token` → **Setup → Claude plan token** |
| Harness shows "(not installed)" | its program isn't on this computer | install it, or pick another harness |
| `grok bridge configuration refused` | unsafe bridge settings | the message names the variable; the bridge must use its own port on `127.0.0.1` |
| Grok job answers 403 `bot not allowed` | bot not in `GROK_INTEGRATION_BOT_IDS` | add its id and restart |

**Tests:** `npm test` uses Unix syntax. On Windows run the tests directly:

```powershell
cd server; npx tsx --test test/*.test.ts
```

(The file-permission test fails on Windows, which has no Unix `0600` permissions; the others pass.)

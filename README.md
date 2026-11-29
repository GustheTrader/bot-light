# bot-light

The core of Bot HQ without the fleet: **one chat window per bot**, driven by whichever agent
harness you are signed into. No screens, no VNC, no voice, no teams, no RevOpt, no Composio.

**Installing on your own computer?** Follow [`LOCAL-SETUP.md`](LOCAL-SETUP.md): install, sign in to
a harness, and connect Grok Bot, step by step for Windows, macOS and Linux.

**Not a developer?** Read [`GETTING-STARTED.md`](GETTING-STARTED.md) instead — same app, no jargon,
with the demo walk-through and the "something went wrong" table.

Run: `npm install && npm run build && npm start` (server on `PORT`, default `8811`; data in
`BL_DATA_DIR`, default `/root/grokbot-lite`). It prints the URL to open, including the access
token it generates on first boot; the token lives in `<dataDir>/token` (0600) and gates every
route except `/api/health`.

Self-contained by design: no `.env`, no external service, no sign-in to look at it. First open
shows **Setup** — click *Start the demo bot* and the app answers offline with canned replies, so
the window, the tool lines and the approval cards can be tried before anyone signs in anywhere.
When the canned answers get old, paste **one** key in the same dialog (OpenRouter or Ollama
Cloud, also DeepSeek direct, Anthropic, OpenAI). The key lands in `<dataDir>/secrets.json`
(0600) and on the harness process's environment, so the next turn uses it — no restart. Storage
is SQLite at `<dataDir>/lite.db`.

If you want to point it at Postgres later, the schema is already written: `server/sql/bot_light.sql`
is the Postgres port of the SQLite tables (same columns, `TIMESTAMPTZ` instead of ISO strings,
identity `seq`, `ON DELETE CASCADE` on child rows, `service_role` grants, no RLS because nothing
but the server talks to it). Put `<dataDir>/supabase.json` (0600) in place with
`{"url":"…","serviceRoleKey":"…","schema":"bot_light"}` — or set `BL_SUPABASE_URL` and
`BL_SUPABASE_SERVICE_ROLE_KEY` — and `env.supabase` is populated at boot. Nothing reads it until
the SQLite store is ported; that port is still unbuilt.

PostgREST picks the schema per request: `Accept-Profile: bot_light` on reads and
`Content-Profile: bot_light` on writes, and a `DELETE` with only the former returns
`PGRST205 Could not find the table 'public.bots'` because it falls back to `public`.

## How it fits with Grok Bot: coordinator and workers

**Grok Bot is the coordinator. Bot Light bots are the workers and coders.**

```
                 ┌────────────────────────────┐
                 │  Grok Bot  (coordinator)   │
                 │  plans, splits, assigns,   │
                 │  collects and reviews      │
                 └─────┬──────────▲───────────┘
          job (brief)  │          │  result (callback / GET job)
                       ▼          │
        ┌─────────── Grok bridge (127.0.0.1:8812) ───────────┐
        ▼                         ▼                          ▼
 ┌──────────────┐         ┌──────────────┐          ┌──────────────┐
 │ Bot Light bot│         │ Bot Light bot│          │ Bot Light bot│
 │ Codex coder  │         │ Claude coder │          │ Pi worker    │
 └──────────────┘         └──────────────┘          └──────────────┘
```

- **Grok Bot decides what gets done.** It breaks a goal into jobs and sends each one to a Bot Light
  bot over the bridge (`POST /api/integrations/grok/jobs`). It picks a bot from the allowlisted
  ones (`GET /api/integrations/grok/bots` shows each bot's harness, model and whether it's busy).
- **Bot Light bots do the work.** Each job runs as an ordinary turn on that bot's harness, in its own
  work folder: writing code, running commands, editing files. Approval cards still apply, so a risky
  step waits for you. A bot takes one job at a time; more queue behind it.
- **Results flow back up.** When a job finishes, Grok Bot gets a callback, or reads it with
  `GET …/jobs/:id`. A worker can also send Grok Bot a note (`send-to-grok`) to report or flag
  something.
- **Make one bot per role.** For example a Codex coder, a Claude Code coder or reviewer, and a Pi
  worker. Put their ids in `GROK_INTEGRATION_BOT_IDS` so Grok Bot can reach them.
- **Workers never take orders from each other or from outside.** The bridge is the only way in. It
  uses a hashed key, accepts connections from this computer only, and keeps an audit row for every
  request.

Setup: [LOCAL-SETUP.md §5](LOCAL-SETUP.md#5-connect-grok-bot-the-bridge).

## What it keeps

| | |
|---|---|
| **Harnesses** | Demo (offline, no key), Codex, Claude Code, Pi, DeepSeek Harness (all bundled), OpenCode |
| **Chat** | turns stream to the page as they happen; tool calls show as one line each |
| **History** | every turn is a row in `lite.db`; a bot keeps its conversation across restarts |
| **Approvals** | an ACP permission request becomes a card you answer (allow / always / deny) |
| **Isolation** | each bot gets its own `HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `PI_CODING_AGENT_DIR`; sign-ins are symlinked in, never copied |
| **Turn caps** | `BH_MAX_CONCURRENT_<HARNESS>` (default 2) turns per harness, so one plan's concurrency limit shows up as a wait, not a hang |

## Harnesses

Every option speaks ACP over stdio, so adding one is a row in `server/src/harness.ts`. All of these
except OpenCode **ship with `npm install`**, pinned to Bot HQ's versions, and run under this Node:

| Harness | Ships as | Signs in with | Status on a fresh install |
|---|---|---|---|
| Demo | built in | nothing | answers offline, canned replies |
| Codex | `@agentclientprotocol/codex-acp` | ChatGPT plan (OAuth) **or** OpenAI key | needs the Codex CLI for plan sign-in |
| Claude Code | `@agentclientprotocol/claude-agent-acp` | Claude plan (OAuth) **or** Anthropic key | needs the Claude Code CLI for plan sign-in |
| Pi | `pi-acp` + `@earendil-works/pi-coding-agent` (the Pi CLI) | any key Pi supports (OpenRouter, Anthropic, OpenAI, DeepSeek), or `pi` then `/login` | loads; needs a key or sign-in to answer |
| DeepSeek Harness | `@deepseek-ai/dsh`, run as `dsh --profile acp` | DeepSeek key, or OpenRouter key with an OpenRouter-routed model | loads; needs a key to answer; Node 24.9+ |
| OpenCode | not bundled | its own | install `opencode` on PATH |

**Pi** is started through `server/scripts/pi-trusted` (`pi-trusted.cmd` on Windows), which runs the
bundled Pi CLI (or `pi` on PATH) with `--approve`, so the bot's own `.pi/mcp.json` loads without an
interactive trust prompt. Pi's sign-in and models come from `~/.pi/agent`, linked into each bot.

**DeepSeek Harness** boots and lists models without a key, but a turn fails with
`no API key for provider route "deepseek-official"` until you save a DeepSeek key in Setup (its
default route is `deepseek-official` / `deepseek-v4-flash`), or an OpenRouter key and pick an
OpenRouter-routed model. On a Node older than 24.9 it shows as not installed.

Hermes is deliberately absent: it has no adapter process, it runs in-process in Bot HQ's engine
loop, which lite does not ship. Listing it here only produced a turn that failed.

## Config

| var | default | meaning |
|---|---|---|
| `PORT` | `8811` | HTTP port (process mode: bind explicitly) |
| `BL_DATA_DIR` | `/root/grokbot-lite` | `lite.db`, session secret, bot work folders |
| `BL_WORK_ROOT` | `<data>/work` | where each bot's `cwd` lives |
| `BL_BOT_HOME` | `isolated` | `shared` reverts to one set of tool config dirs |
| `BH_HARNESS_PERMISSIONS` | `ask` | `allow` grants every ACP permission, `deny` refuses all |
| `BH_MAX_CONCURRENT` / `BH_MAX_CONCURRENT_<HARNESS>` | `2` | turns per harness, `0` off |

## Grok bot bridge

The link between the coordinator (Grok Bot) and its workers (these bots). Ported from Bot HQ (`routes-grok.ts`, `grok-*.ts`): Grok Bot sends a bot a job, the job runs as an
ordinary turn on that bot's own harness, and the result goes back through an outbox with retries.
Off until you set:

| var | meaning |
|---|---|
| `GROK_BRIDGE_PORT` | the bridge's own listener (loopback, never the main port), e.g. `8812` |
| `GROK_INTEGRATION_KEY_SHA256` or `_FILE` | SHA-256 of the bearer key Grok Bot sends (the file form revokes without a restart) |
| `GROK_INTEGRATION_BOT_IDS` | comma-separated bots Grok Bot may target; empty means none |
| `GROK_CALLBACK_ENABLED=1` | deliver replies through `GROK_NOTIFY_PATH` (default `/usr/local/bin/thoth-notify`); otherwise they wait in `grok_outbox` |

Routes on the bridge port: `POST /api/integrations/grok/jobs` (`botId`, `title`, `brief`, `sourceRef`;
a replayed `sourceRef` returns the same job), `GET …/jobs/:id`, `GET …/bots` (allowlisted bots).
`POST /api/bots/:id/send-to-grok` sends Grok Bot a note through the same outbox. Lite bots never ask
a question mid-job, so `…/jobs/:id/reply` always answers 409. `node server/dist/grok-outbox-cli.js
status | redrive --all-dead | alerts` manages dead callbacks.

## Sign-in and keys

**Per bot: subscription (OAuth) or API key.** Codex and Claude Code bots have a Sign-in switch in the
Engine card. *Plan* uses a ChatGPT or Claude subscription: sign in from the browser (Codex: ChatGPT
device code; Claude: approve and paste the code, Bot HQ's flow), saved in the bot's own config
folder, or use the machine's `codex login` / a `claude setup-token` token saved in Setup. *API key*
uses `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` from Setup. A bot gets only the credential for its mode
(`bots.auth`), so a key never overrides a plan. Before a login is written for a bot, its link to your
own `~/.codex/auth.json` or `~/.claude/.credentials.json` is replaced by its own file, so yours are
never overwritten.

Pi and DeepSeek Harness read the keys saved in Setup (OpenRouter, DeepSeek, Anthropic, OpenAI) from
their environment. Keys live in `<dataDir>/secrets.json`, never in git.

**Windows notes.** Keep the clone path short (`C:\bot-light`): Windows cannot start a program, or run
an install script, past 260 characters. If `codex.exe`'s path would pass that, the Codex on PATH is
used instead (`CODEX_PATH` overrides); if `npm install` fails with `spawn cmd.exe ENOENT`, use a
shorter path or `npm install --ignore-scripts` (the scripts it skips are no-ops). Sign-ins are linked
into bots with junctions and hard links, which Windows allows without admin rights.

## API

Every route except `/api/health` needs the access token (`Authorization: Bearer <token>`, or the
cookie the `?token=` link sets).

| Area | Routes |
|---|---|
| App | `GET /api/health`, `GET /api/setup`, `POST /api/keys`, `DELETE /api/keys/:name` |
| Harnesses | `GET /api/harnesses`, `GET /api/harnesses/:id/models` |
| Bots | `GET\|POST /api/bots`, `PATCH\|DELETE /api/bots/:id`, `POST /api/bots/:id/new-chat`, `GET /api/bots/:id/rows`, `POST /api/bots/:id/turns` (SSE) |
| Approvals | `GET /api/bots/:id/approvals`, `POST /api/approvals/:id` |
| Sign-in | `GET\|POST /api/bots/:id/auth`, `POST /api/bots/:id/login`, `POST /api/bots/:id/login/finish`, `DELETE /api/bots/:id/login` |
| Settings | `GET /api/portraits`, `GET /api/bots/:id/profile`, skills `POST /api/bots/:id/skills` · `PATCH\|DELETE /api/skills/:id`, memories `POST /api/bots/:id/memories` · `DELETE /api/memories/:id`, routines `POST /api/bots/:id/routines` · `PATCH\|DELETE /api/routines/:id` · `POST /api/routines/:id/run` |
| Grok | `GET /api/bridge`, `POST /api/bots/:id/send-to-grok`; the bridge's own port: see above |

It binds loopback and is meant for one person on one machine. Do not publish it as-is.

## Tests

`npm test` — the six harness options, DeepSeek's ACP command, per-bot home isolation, Setup keys.
On Windows run `cd server; npx tsx --test test/*.test.ts` (the npm script uses Unix syntax); the
file-permission test fails there because Windows has no Unix `0600` permissions.

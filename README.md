# bot-light

The core of Bot HQ without the fleet: **one chat window per bot**, driven by whichever agent
harness you are signed into. No screens, no VNC, no voice, no teams, no RevOpt, no Composio.

Run: `npm install && npm run build && npm start` (server on `PORT`, default `8811`; data in
`BL_DATA_DIR`, default `/root/grokbot-lite`). Web UI is served at `/`.

## What it keeps

| | |
|---|---|
| **Harnesses** | Hermes (built in), Codex, Claude Code, Pi, OpenCode, DeepSeek Harness |
| **Chat** | turns stream to the page as they happen; tool calls show as one line each |
| **History** | every turn is a row in `lite.db`; a bot keeps its conversation across restarts |
| **Approvals** | an ACP permission request becomes a card you answer (allow / always / deny) |
| **Isolation** | each bot gets its own `HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `PI_CODING_AGENT_DIR`; sign-ins are symlinked in, never copied |
| **Turn caps** | `BH_MAX_CONCURRENT_<HARNESS>` (default 2) turns per harness, so one plan's concurrency limit shows up as a wait, not a hang |

## Harnesses

Every non-Hermes option speaks ACP over stdio, so adding one is a row in `server/src/harness.ts`:

```ts
{ id: 'deepseek', name: 'DeepSeek Harness', subscription: 'Its own providers', command: ['dsh', '--profile', 'acp'] }
```

**DeepSeek Harness needs a key.** `dsh` boots and serves ACP without one, but a turn fails with
`no API key for provider route "deepseek-official"`. Either export `DEEPSEEK_API_KEY` in the
service environment, or pick an OpenRouter-routed model with `OPENROUTER_API_KEY` set — the
harness passes both through to the adapter process.

Hermes is listed but not an ACP harness: it needs Bot HQ's gateway, so a bot on Hermes answers
`this harness is not an ACP harness` here. Pick a real harness.

## Config

| var | default | meaning |
|---|---|---|
| `PORT` | `8811` | HTTP port (process mode: bind explicitly) |
| `BL_DATA_DIR` | `/root/grokbot-lite` | `lite.db`, session secret, bot work folders |
| `BL_WORK_ROOT` | `<data>/work` | where each bot's `cwd` lives |
| `BL_BOT_HOME` | `isolated` | `shared` reverts to one set of tool config dirs |
| `BH_HARNESS_PERMISSIONS` | `ask` | `allow` grants every ACP permission, `deny` refuses all |
| `BH_MAX_CONCURRENT` / `BH_MAX_CONCURRENT_<HARNESS>` | `2` | turns per harness, `0` off |

## API

`GET /api/health`, `GET /api/harnesses`, `GET /api/harnesses/:id/models`,
`GET|POST /api/bots`, `DELETE /api/bots/:id`, `POST /api/bots/:id/new-chat`,
`GET /api/bots/:id/rows`, `POST /api/bots/:id/turns` (SSE), `GET /api/bots/:id/approvals`,
`POST /api/approvals/:id`.

No auth: it binds loopback and is meant for one person on one machine. Do not publish it as-is.

## Tests

`npm test` — the six harness options, DeepSeek's ACP command, per-bot home isolation.

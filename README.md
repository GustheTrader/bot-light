# bot-light

The core of Bot HQ without the fleet: one machine, a handful of bots, real harnesses, and a chat
window that shows the work. No Orgo screens, no VNC, no Composio, no voice, no teams, no RevOpt.

Built from the Bot HQ substrate, not a rewrite: `server/src/harness.ts` is the ACP harness runner —
one adapter process per bot, streaming the agent's updates as chat events — carried over with its
tests, so a fix lands in both projects.

## Run

```bash
npm install
npm run dev                 # server + API on :8811
```

Open `http://127.0.0.1:8811`. Data (SQLite, per-bot homes, work dirs) lives in `BL_DATA_DIR`,
default `/root/grokbot-lite`.

## Harnesses

| id | program | sign-in |
|---|---|---|
| `hermes` | built in | — (not wired in lite yet) |
| `codex` | `codex-acp` | ChatGPT |
| `claude-code` | `claude-agent-acp` | Claude |
| `pi` | `pi-acp` | its own providers |
| `opencode` | `opencode acp` | its own providers |
| `deepseek` | `dsh --profile acp` | `DEEPSEEK_API_KEY` |

The DeepSeek Harness boots over ACP (`dsh --profile acp`) and reports its model option as a
`[route, model]` pair (`["deepseek-official","deepseek-v4-flash"]`). A turn needs
`DEEPSEEK_API_KEY` in the server's environment; the flat model dropdown cannot render that pair yet,
so a DeepSeek bot runs on its default model until the picker learns provider routes.

Every harness gets its own `HOME`/`CODEX_HOME`/`CLAUDE_CONFIG_DIR`/`PI_CODING_AGENT_DIR` under
`<workRoot>/.homes/<botId>`, with the sign-in files symlinked in — one sign-in serves every bot,
transcripts stay per bot. `BH_BOT_HOME=shared` reverts to one shared set.

Turns are capped per harness (`BH_MAX_CONCURRENT_<HARNESS>`, default 2, `0` off) so a plan's
concurrent-session limit shows up as a waiting turn instead of a hang.

## Approvals

A harness asking to run a command raises a card in the conversation. `BH_HARNESS_PERMISSIONS`
is `ask` (default), `allow`, or `deny`. An "always" answer is remembered per tool kind in
`policies`.

## What is not here

Hermes engine loop, MCP tool server, Orgo screens, voice, Composio, teams, RevOpt, Macro,
data-plane search. Those are the full Bot HQ.

## Layout

```
server/src/harness.ts   ACP runner, per-bot env, turn slots, approvals
server/src/agent/loop.ts  approval rows + waiters
server/src/db.ts        bots, rows, approvals, policies
server/src/index.ts     Hono API + SSE turn stream + static UI
web/                    the chat window (no build step)
```

MIT.

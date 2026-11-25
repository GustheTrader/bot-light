# Bot HQ Lite — plan

Drafted 2026-11-25. Source of facts: `Projects/bot-hq` at 21,758 LOC (server 11,374 / web 10,384), read this session.

## 1. What "lite" means

A single-user Bot HQ that keeps **the seven options that make it useful** and drops everything that needs a
second vendor account. Every bot runs on an **ACP harness** (Codex, Claude Code, Pi, OpenCode, or Hermes)
authenticated by a **model subscription you already pay for** — no per-token API keys needed to try it — or by a
key when that is the better deal (§4). It keeps the
**Grok bot bridge** as its one external door, and shares one **team memory** across its bots: local Honcho for what
was said, the local Obsidian vaults for facts a human curated (§5).

The line: if a feature needs Orgo, Composio, a VNC session, or a xAI realtime key, it is out.

| | Full Bot HQ | Lite |
|---|---|---|
| Where a bot runs | Hermes gateway per bot | One ACP adapter process per bot (`server/src/harness.ts`) |
| Bot's "computer" | Orgo VM screen + VNC + dressed desktop | A per-bot working directory; optional CDP browser if one is started |
| Auth | API keys or subscription sign-in | Both: subscription sign-in first, API key as the fallback path (§4) |
| Connected apps | Composio OAuth, approvals on writes | Generic MCP client; approvals on any tool that is not read-only |
| Extras | voice, teams, RevOpt, Macro, T3 Code tab, Superset, buildflow | none |
| Scale | 4 bots (Orgo screen limit) | bounded by memory and per-subscription rate limits, ~6–8 realistic |

## 2. Cut list, with numbers

**Keep (core, 5,300 LOC of the current 11,374 server lines).**

| File | LOC | Why it stays |
|---|---|---|
| `server/src/harness.ts` | 466 | The whole ACP substrate: spawn adapter, session, stream updates as Hermes-shaped events |
| `server/src/agent/loop.ts` | 562 | Per-bot serial turn queue — the thing that makes concurrent bots sane |
| `server/src/routes.ts` | 570 | Chat, SSE events, bot CRUD (trim to ~350) |
| `server/src/agent/tools.ts` | 582 | `save_file`, routines, tasks, `send_to_bot`, `ask_user` (trim Composio tools, ~380) |
| `server/src/mcp.ts` + `store.ts` + `db.ts` | ~600 | `/mcp/<bot>` endpoint, append-mostly rows, SQLite |
| `server/src/subscriptions.ts` | 95 | Plan detection from `~/.codex/auth.json`, `~/.claude/.credentials.json`, `~/.pi/agent/auth.json` |
| `server/src/dataplane/*` + `server/src/agent/prompt.ts` | ~900 | Phase-0 data tools (`data_search/read/list/grep`) already verified 20/20 |
| `server/src/routes-grok.ts` + `grok-*.ts` | 605 | The Grok bot bridge: keyed listener, jobs, outbox, audit |
| `web/src` (chat, transcript, engine panel) | ~2,000 of 10,384 | `Transcript.tsx`, `Composer.tsx`, `EngineSettings.tsx`, bot list |

**Drop (6,000+ LOC and three vendor dependencies).**

| Drop | LOC | Consequence / replacement |
|---|---|---|
| `voice.ts` + `web/src/voice/*` | 917 | No voice. Dictation can come back later as a browser API call |
| `computer.ts`, `desk.ts`, `vnc.ts`, `orgo.ts`, `server/box/*` | ~1,200 | No shared VM, no VNC, no screen dressing. Bots get `work/<botId>/` and a Library dir |
| `composio.ts`, `triggers.ts` | ~700 | Connected apps come from the MCP client in `dataplane/`. Approvals stay |
| Teams, RevOpt, Macro, `macro-client.ts`, `buildflow.ts`, `superset.ts` | ~1,800 | Gone; teams were a multi-agent feature that the loop does not need |
| `code-workspace.ts`, `routes-projects.ts`, `projects.ts` | ~600 | Code tab out; if wanted, link to T3 directly |
| `engine.ts` Hermes home management | 531 → ~120 | An ACP harness needs a binary + a cwd, not a Hermes home, gateway, port, and credential file |

## 3. Harness substrate

One process per bot, started lazily on first turn, reaped after 15 min idle:

```mermaid
flowchart LR
  B[browser: chat + SSE] -->|POST /api/bots/:id/turns| S[lite server<br/>Hono + SQLite]
  S --> Q[per-bot serial queue]
  Q --> A1[codex-acp]
  Q --> A2[claude-agent-acp]
  Q --> A3[pi-acp]
  Q --> A4[opencode acp]
  A1 & A2 & A3 & A4 -->|ACP JSON-RPC over stdio| Q
  S -->|MCP /mcp/:bot| A1 & A2 & A3 & A4
  S --> D[(sqlite: bots, rows, policies, routines)]
  S -->|keyed listener| G[Grok bot bridge]
```

Facts that decide the design:

- `harness.ts` already normalizes all four adapters into the same event shapes as Hermes, and `loop.ts` already
  treats them alike. This is the part of Bot HQ that was built right; port it verbatim.
- `harness.ts` **auto-allowed every ACP permission request** (`answer()` asked for `allow_once`). For a root-running
  bot that was the single biggest hole in the lite build; **fixed in full HQ 2026-11-25** (§9.1) — requests now go to
  an approval card and `BH_HARNESS_PERMISSIONS` sets the mode. Keep lite's default at `ask` and never ship `allow`.
- Each harness needs its own config dir. Codex and Claude Code read `~/.codex` / `~/.claude`; give each bot
  `HOME`-level overrides (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `PI_CODING_AGENT_DIR`) so bots cannot read each
  other's credentials, and set `cwd` to `work/<botId>/`.

## 4. Auth: subscription sign-in and API keys, both

Settled 2026-11-25: **both**. A bot's engine is chosen by what is signed in, but a key is a first-class path, not a
fallback, because Hermes (the default engine) is key-only and because a throttled subscription has to hand its work
to something. Lite reads plan facts only — the pattern `subscriptions.ts` already implements — and never emits a token.

| Subscription | Sign-in file | What lite reads | Harnesses it unlocks |
|---|---|---|---|
| ChatGPT Plus/Pro | `~/.codex/auth.json` → `tokens.id_token` claims | `chatgpt_plan_type`, `chatgpt_subscription_active_until` | Codex |
| Claude Pro/Max | `~/.claude/.credentials.json` → `claudeAiOauth` | `subscriptionType` | Claude Code |
| Pi providers | `~/.pi/agent/auth.json` | provider ids + plan | Pi |
| Ollama Cloud / Modal endpoint | provider config | model list | Pi, OpenCode, Hermes |
| xAI | *not a subscription surface* | — | Grok stays API-key or via the bridge |

### 4.1 The API-key path

| Path | Where the key lives | Reaches |
|---|---|---|
| Hermes gateway (default engine) | `~/.hermes/config.toml` + `/etc/llm` provider routing | any OpenAI/Anthropic-shaped endpoint: OpenRouter, Modal `llm-endpoint`, Ollama Cloud |
| Codex / Claude Code | `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` read by the ACP adapter | the same models, billed per token, no plan cap |
| Pi / OpenCode | their own provider configs (`~/.pi/agent/auth.json`, `opencode` models) | anything they can be pointed at |

Rules the panel enforces: an engine row shows **how** it is authenticated (`plan: Claude Max` vs `key: openrouter`)
and the two are never silently mixed; a missing key is a named error with the env var to set, not a 401 in a turn;
subscription first, key second (fall back only on a quota error, and say so in the transcript) so metered spend stays
visible. Keys stay in `Settings > Advanced` secrets and `/etc/*.env`; lite never writes them into `DB_PATH` or the
transcript.

Three constraints to accept up front, not discover in week two:

1. **One account, N bots, shared limits.** A Claude Max window is a rolling 5-hour quota. Eight bots on one
   subscription will throttle each other. Lite needs a per-account concurrency cap (start at 1 for Claude, 2 for
   Codex) plus a visible "waiting for quota" state instead of a silent hang.
2. **Terms.** Running bots on a consumer subscription is the user's call, and provider terms vary. Lite surfaces
   the plan it found; it does not pretend the plan permits automation.
3. **No rotation.** When the token expires the harness fails with a provider error. Map those to one message:
   "Claude plan expired — re-run sign-in," with the command shown, rather than a stack trace.

## 5. Team memory: Honcho + an Obsidian vault, both local

Both already exist on this box, so this is wiring, not installing.

| Layer | What it is here | Who writes | Read by |
|---|---|---|---|
| **Honcho** 3.6.1 | `127.0.0.1:8011`, supervised program `honcho` (`/usr/local/lib/honcho/zo-start.sh` runs api + deriver from `/opt/honcho` via `/opt/honcho-venv`). Auth on (`HONCHO_API_KEY` in `/var/lib/honcho/env`); one workspace today (`thoth-eval`). Deriver / summary / dialectic = `openai/gpt-4o-mini`; embeddings `openai/text-embedding-3-small` (1536-d) through OpenRouter, batch age 60 s | lite bots, through one tool pair | bots (`context`, `representation`, `search`, `chat`) and the UI |
| **Obsidian vaults** | `/home/workspace/Vaults` — 17 app vaults + `_hub`, `workspace/**` is the only indexed tree (`Vaults/docs/DESIGN.md`) | humans, and `seed_vaults.py` on a PR | everything (plain markdown) |
| Hindsight 1.2.0 + gnoesis | `127.0.0.1:8888` / `:7878` | already wired as the **Hermes** memory provider | Hermes bots |

**Embeddings, settled 2026-11-25.** Ollama Cloud cannot serve them: the account exposes 25 chat models and none are
embedding-capable (`/api/embed` → 401, `/v1/embeddings` → 404), so pointing Honcho there is not an option. Instead a
local OpenAI-compatible embedder runs as process service `honcho-embed` on `127.0.0.1:8021` (`/opt/honcho-embed`,
`BAAI/bge-base-en-v1.5`, 768-d, CPU, offline cache). Honcho's `EMBEDDING_VECTOR_DIMENSIONS` is baked into the
`vector(N)` columns at table-creation time, so 768 needs a fresh database rather than a migration: `switch-honcho.sh`
creates `honcho_local`, leaves the existing `honcho` DB (workspace `thoth-eval`, 6 rows) untouched, and repoints the
service. The deriver stays on `gpt-4o-mini`; only embeddings move off the cloud.

Division of labour, which is the whole design: **Honcho holds what was said and what it implies** (peers, sessions,
derived conclusions — the stuff a new bot cannot reconstruct from files); **the vault holds durable facts a human
curated** (ports, paths, incidents, decisions). Neither is a chat log dump: rows already live in `rows`.

**Namespace.** One Honcho workspace per lite instance (`bot-hq-lite`), one peer per bot (`bot:<id>`) plus one peer
for the owner, one session per conversation (`conv:<conversation>`), `scope` set to the team so a team's memory does
not bleed into another's. A lite bot never sees a peer from a different workspace, which is what stops a shared
memory from becoming a prompt-injection channel between bots.

### 5.1 Embeddings: local, not Ollama Cloud (checked 2026-11-25)

Ollama Cloud is **not** an embedding provider. The key authenticates and `/api/tags` lists 25 chat models, none with
the `embedding` capability; `/api/embed` answers `401 unauthorized` for `nomic-embed-text`, `mxbai-embed-large`,
`qwen3-embedding`, `embeddinggemma` and `all-minilm`, and `https://ollama.com/v1/embeddings` is `404 path not found`.
So "embed on Ollama Cloud" is not a config change we can make — it does not exist.

What does exist: process service `honcho-embed` (`/opt/honcho-embed`, `127.0.0.1:8021`, loopback only) serving
`POST /v1/embeddings` OpenAI-compatible from `BAAI/bge-base-en-v1.5` on CPU with sentence-transformers, warm load,
`/health`. Verified: 768-dim vectors, related pair 0.80 vs unrelated 0.48. `EMBED_MODEL` switches the model; the
weights are cached in `/root/.cache/huggingface`.

The catch is dimension. Honcho sizes `message_embeddings.embedding` and `documents.embedding` as `vector(1536)` from
`EMBEDDING.VECTOR_DIMENSIONS` at table-create time, and bge-base is 768. Repointing Honcho therefore needs a **new
database** (`honcho_local`, tables created at 768 by alembic on boot) — not a change to the live `honcho` DB, which
holds the `thoth-eval` workspace. That is a one-command switch kept in `/opt/honcho-embed/switch-honcho.sh`, and it is
the one thing here that needs GUS's word. Leaving embeddings on OpenRouter costs ~$0.02 per million tokens; the
embedding switch saves almost nothing and buys locality — the honest reason to do it is that nothing leaves the box.

**Tool surface** (on the same `/mcp/<bot>` the data plane uses): `memory_remember(text)`, `memory_recall(query)`,
`memory_card(peer)`, `vault_search(q)` (read-only), `vault_note(path, body)` which writes a **branch + PR** rather
than the file, because the vault is ground truth and hand edits must stay reviewable.

**Cost gate.** Every `memory_remember` costs a deriver LLM call per 60-second batch plus a 1536-d embedding — small,
but it is metered spend on a hosted key, so it ships **off by default** (`BH_MEMORY=off`), with one workspace enabled
for a week of observation before any bot writes for real. `vault_search` is free and can be on from day one (it is a
grep over markdown until `unified-memory`'s `ObsidianIndex` is deployable — that indexer is marked DO-NOT-DEPLOY in
`Vaults/docs/DESIGN.md` §4, so do not build on it yet).

**Why not just one of them.** Honcho alone is opaque to a human reading the repo and priced per token to write; the
vault alone cannot answer "what did this team conclude last Tuesday, and why" without reading every note. The pair is
the cheap version of both: derived recall on demand, durable facts on disk.

## 6. Grok bot bridge (keep, and close the loop)

`routes-grok.ts` is already the right shape: its own listener on loopback, SHA-256-hashed scoped key, peer check,
throttle, DB rate limit, `grok_audit` row per request. It carries jobs in (`grok_jobs`) and callbacks out
(`grok_outbox` with retries, redrive CLI, dead-letter). Port it unchanged, then add the missing direction:

| Direction | Today | Lite |
|---|---|---|
| Grok bot → HQ bot | `POST /api/integrations/*` creates a job, dispatch posts into the bot's turn queue | same |
| HQ bot → reply | webhook with retries via outbox | same |
| HQ bot → other HQ bot | `send_to_bot` tool | same, plus cross-process when more than one lite instance runs |
| Lite bot → Grok bot | *nothing* | `send_to_grok_bot` tool posting to the bridge's own job API, so a lite bot can hand work to a full-fleet bot |
| Fleet view | *nothing* | `GET /api/bridge/peers` — which bots exist on the other side, so the UI can show them |

Rule to hold: the bridge is the **only** inbound door. No second API surface, no shared SQLite across processes.
`/root/grokbot` (full HQ data: `grokbot.db`, `files/`, `profiles/`) is read-only to lite, and lite uses its own
`DB_PATH` and its own `work/` root.

## 7. Data model

SQLite, WAL, one file, six tables. Everything else in the current schema is teams/RevOpt/Composio bookkeeping.

```
bots(id, name, role, harness, model, effort, work_dir, memory_peer, created_at)
rows(seq, bot_id, updated_seq, kind, body_json)          -- transcript, append-mostly
policies(bot_id, tool, decision)                          -- always-allow memory
approvals(id, bot_id, tool, args_json, status, decided_at)
routines(id, bot_id, cron, instruction, enabled, last_run)
bridge_jobs / bridge_outbox / bridge_audit                -- unchanged from grok-*

`memory_peer` is the Honcho peer id; nothing else about memory is stored locally — the workspace, session and
conclusions live in Honcho's own Postgres, so a lite rebuild does not lose the team's memory.
```

## 8. Milestones with acceptance tests

Each milestone is done when its test passes, not when the code exists.

| # | Scope | Acceptance |
|---|---|---|
| **M0** (1 day) | Port harness/loop/routes/store/db into a new tree. Boot with `DB_PATH=./lite.db`. Trim `engine.ts` to a harness registry | Two bots on two different harnesses, 3 turns each, transcript persists across restart, zero Orgo/Composio env vars set |
| **M1** (1 day) | Subscription panel: read the three sign-in files, show plan + expiry, block a harness whose subscription is absent | Panel reports the real plan on this box; picking Codex with no `~/.codex/auth.json` explains why instead of failing at turn 1 |
| **M2** (1 day) | MCP surface: `data_*` + Library + `send_to_bot` + routine/task tools | `server/scripts/eval-data-plane.mjs` re-run: quote ≥ 0.95, top-3 ≥ 0.75 over the same 20 questions |
| **M3** (1 day) | Grok bridge port + `send_to_grok_bot` + `/api/bridge/peers` | Signed POST from an external bot creates a job, reply lands in outbox and is delivered once; a replayed POST does not double-post |
| **M4** (1 day) | Approvals on ACP permission requests and on non-read tools; routines scheduler | A `write` tool blocks until allow; "don't allow" returns a refusal the agent does not retry; a cron routine produces a row |
| **M5** (1 day) | Memory: `vault_search` (free) now, `memory_*` against local Honcho behind `BH_MEMORY` | `vault_search` returns the bot-hq note for "what port is bot-hq on"; with `BH_MEMORY=on`, a bot writes one conclusion and a second bot reads it back through `memory_card`, in under 90 s |

Total: about a week of focused work, and M0–M2 is a usable product. M4's ACP half is already written — see §9.1.

## 9. Risks, ranked

1. **Bots still run as root.** The permission hole is closed (§9.1) and each bot now has its own `HOME`,
   `CODEX_HOME`, `CLAUDE_CONFIG_DIR` and `PI_CODING_AGENT_DIR` (§9.2), so a harness turn cannot read another bot's
   transcripts or credentials — but a bot that gets an approval card can still write anywhere. Lite must run each bot
   as its own non-root uid with `work/` as the only writable path, and say in the UI which approval it is asking for
   in plain words, not a tool id.
2. **Subscription throttling** masquerading as a hang. **Fixed in full HQ 2026-11-25** (§9.2). The remaining half is
   the quota state from §4: the cap stops the hang, it cannot say "the plan's limit resets at 14:00".
3. **Scope creep back to full HQ.** The cut list is the contract. Anything that needs Orgo, Composio, or voice is
   a separate app, not a lite feature.
4. **Two Bot HQ codebases drifting.** Port files in, do not fork-and-delete: keep `harness.ts`, `loop.ts`, and
   `agent/tools.ts` byte-identical where possible so a fix lands in both.
5. **Memory becomes a spend leak.** Honcho writes call an LLM and an embedding; a chatty bot writing every turn is a
   metered bill. Keep `BH_MEMORY` off by default and let only the tools, never the turn loop, write.

### 9.1 Fixed in full HQ, 2026-11-25 (commit `70f1d39`)

`harness.ts` answered `allow_once` to every ACP permission request, so any bot on Codex, Claude Code, Pi or OpenCode
had a root shell through a harness turn. Requests now go to the same approval card the MCP tools use
(`requestApproval`), a standing `always_allow` in `policies` answers without a card, and `BH_HARNESS_PERMISSIONS`
(`ask` default, `allow`, `deny`) sets the mode. Built, restarted, `/api/health` 200. Lite ports this file as-is, so
M4's ACP half is already done.

### 9.2 Also shipped in full HQ, 2026-11-25

- **Per-bot home and config dirs** (`c5d82d9`). Each bot runs with its own `HOME`, `XDG_*`, `CODEX_HOME`,
  `CLAUDE_CONFIG_DIR` and `PI_CODING_AGENT_DIR` under `/root/grokbot/files/.homes/<botId>`. Sign-in files, model
  lists, skills, `policy-limits.json` and the git/gh identity are **symlinked** in from the shared root config, so one
  sign-in still serves every bot and rotating it updates all of them; transcripts, caches and session state stay
  per-bot. `BH_BOT_HOME=shared` restores the old single set. Tests: `server/test/harness-home.test.ts`.
- **Concurrent-turn cap per harness** (`f4600f5`). One subscription serves every bot on a harness, so turns now wait
  for a slot (default 2 per harness) instead of racing the plan's concurrent-session limit and hanging.
  `BH_MAX_CONCURRENT_<HARNESS>`, or `BH_MAX_CONCURRENT` for all; `0` disables. An aborted queued turn releases its
  place. Tests: `server/test/harness-slots.test.ts`. Full suite 155/155; service restarted, `/api/health` 200.

**Why non-root is not done in full HQ.** The subscriptions are signed in as root: `/root/.codex`, `/root/.claude`,
`/root/.pi` and `/root` itself are 0700, so a non-root bot cannot read the credentials it runs on. Non-root belongs in
lite, where the app and its bots can be installed under one dedicated uid and the sign-in happens as that uid.

## 10. Decisions

Settled by GUS 2026-11-25: **subscription and API key both** (§4), **team memory = local Honcho + local Obsidian
vaults** (§5), and the ACP permission fix lands in full HQ now rather than waiting for M4 (§9.1).

Still open, and cheap to answer later: whether the vault write path (`vault_note`) opens a PR or commits straight to
`main` on the private `zo-vaults` repo, and whether lite gets its own Honcho workspace or joins `bot-hq` when full HQ
starts writing memory too.

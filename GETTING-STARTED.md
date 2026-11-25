# Bot Light — the plain-English guide

For anyone who wants to *use* it, not read code. No jargon where a normal word will do.

---

## The 30-second version

**What it is.** A chat window on your own computer where one AI agent does actual work — reads your
files, writes things, runs commands — instead of only talking about them.

**Why it exists.** The full Bot HQ is a control room for a fleet of bots with screens, phones, teams
and connected apps. This is the single-seat version: one window, one bot at a time, no fleet.

**What makes it different.** You can open it and try it before you sign in to anything. Press one
button and a demo bot answers you. Nothing is charged, no account is created, no key is needed.

**When you want real answers**, you connect one thing you already have — a ChatGPT or Claude
subscription, or a key from a model provider — and the same window starts doing real work.

**What it costs to run.** Nothing. It runs on the machine it is installed on. The only cost is
whatever your model provider charges you, and that bill is theirs, not this app's.

**What it is not.** There are no per-bot screens, no voice calls, no team chat, no app integrations.
Those live in the full Bot HQ.

---

## What you need

- A web browser.
- That is all, for the demo.

For real work you need one of:

| Door | What you need | Good if |
|---|---|---|
| **A — a plan you already pay for** | ChatGPT Plus/Pro, or Claude Pro/Max, signed in once on the machine that runs Bot Light | You already pay monthly and don't want a second bill |
| **B — a key** | One key from OpenRouter, Ollama Cloud, DeepSeek, Anthropic or OpenAI | You want to pay per use, or you already have a key |

Pick one door. You do not need both.

---

## Step 1 — open it

**If it is running on your own computer**, the app prints its address when it starts:

```
open http://127.0.0.1:8811/?token=…
```

Click that line (or paste it into your browser). The `?token=…` part is the key to the front door:
it is remembered after the first visit, so you only do this once.

**If someone set it up for you**, ask them for the link *including the token*. Without it you get a
one-line message saying the app is locked — that is the lock working, not a bug.

---

## Step 2 — press **Start the demo bot**

The first screen you see is a setup panel. Ignore the key boxes for now and press **Start the demo
bot**.

You now have a bot. Type anything at the bottom and press Enter.

**What you are looking at:**

- Your message appears on one side, the answer on the other.
- Answers arrive word by word, because the bot is "thinking out loud" as it writes.
- A thin line like `demo.echo · …` is a *tool step* — a real bot shows the file it read, the command
  it ran, or the page it opened, one line each.
- The demo bot's answers are canned on purpose. Read one: it explains what a real bot does
  differently. This is how you show someone the app in thirty seconds.

**The demo costs nothing** and works with no internet, no account and no key. That is deliberate —
a demo that fails because of some unrelated setup teaches nobody anything.

---

## Step 3 — actually use it

The chat box is not a search engine. It is an assistant that can *do* things on the machine:

- "Look at the folder `~/Documents/invoices` and tell me which ones are unpaid."
- "Write a one-page summary of these notes as `summary.md`."
- "Find every mention of 'deposit' in this project and list the file and line."

**Three habits that make it much better:**

1. **Say what finished looks like.** "A file called summary.md with five bullet points" beats
   "summarise this".
2. **Give it the place.** Point at a folder or file rather than describing it.
3. **Answer the approval cards.** If the bot wants to run a command or change a file, a small card
   appears in the conversation: **Allow** (once), **Always** (for this kind of action from now on),
   or **Deny**. Nothing risky happens until you answer.

---

## Step 4 — switch to a real model

Open **Setup** in the left bar (it is the same panel you saw on the first day).

**Door A — you already pay for a subscription.** Somebody with access to the machine signs in once,
in a terminal:

```bash
claude      # then type /login inside it        (Claude Pro / Max)
codex login                                     (ChatGPT Plus / Pro)
```

Then create a bot and pick **Claude Code** or **Codex** from the *Harness* list. From then on that
bot answers with your plan; there is no key to paste and no per-word charge.

**Door B — you want to paste a key.** In the same Setup panel, find the provider and paste the key:

- **OpenRouter** is the easiest single choice: one key, most models, pay as you go.
- **Ollama Cloud** works too, and is the cheapest of the big hosted options.
- **DeepSeek direct**, **Anthropic** and **OpenAI** are there if you already have those keys.

Press **Save**. The next message you send uses it. No restart, no config file.

**What happens to your key:** it is written to a file on that machine that only its owner can read,
it is never put in the code or in git, and it is never shown back to you — the panel only ever says
the last four characters. It travels to the provider you chose and nowhere else.

**Which harness to pick for a key:** a key alone does not choose an engine. Pair it with the
**DeepSeek Harness** option (works with a DeepSeek key, or with an OpenRouter key and an
OpenRouter-routed model). If its model list comes back empty, that engine has no working route yet — sign it
in, or paste the key it names in the error text.

---

## Where your things live

Everything for one installation sits in one folder:

| Thing | What it is |
|---|---|
| `lite.db` | The conversations. Delete it and you start clean. |
| `secrets.json` | Your provider keys. Owner-readable only. Never in git. |
| `token` | The front-door password. Deleting it makes a new one on next start. |
| `work/<bot>` | The folder each bot works in, plus its own private settings. |

Copy that folder and you have moved the whole app. Back it up by copying it.

---

## Safety, in one paragraph

A bot here can run commands on the machine it lives on. That is the point — and it is why the app
has a token, why approvals exist, and why you should not put it on the open internet for strangers.
Treat the link like a house key. If you ever think it leaked, delete the `token` file and restart:
a new one is generated and the old link stops working.

---

## If something goes wrong

| What you see | What it means | What to do |
|---|---|---|
| "Bot Light is locked" | You opened the address without the token | Open it again with `?token=…` from the start-up line |
| `… is not installed on the computer` | That engine is not on this machine | Pick another harness, or install it |
| `no API key for provider route …` | The engine is there but has no key | Paste the matching key in Setup |
| The bot answers in canned text | You are on the demo bot | Create a new bot with a real harness |
| A turn sits still for a long time | Your plan allows only so many sessions at once, or the bot is waiting on an approval card | Check for a card in the conversation; otherwise wait, the app queues turns instead of failing them |
| The model list is empty | That harness has not been signed in | Sign in on the machine, or paste the key it asks for |

---

## What it does not do (yet)

- **More than one person.** It is built for one owner. There are no accounts.
- **Screens.** A full Bot HQ bot has its own desktop you can watch. This does not.
- **Teams, schedules, connected apps, voice.** All deliberately left out.
- **Cloud storage.** Everything is local in one file today. A hosted database is a later change,
  not a setting.

---

## For whoever maintains it

```bash
npm install && npm run build && npm start     # first run makes its own token and prints the link
npm test                                     # 6 tests
```

It runs as `bot-light` on this machine at `127.0.0.1:8811`, data in `/var/lib/bot-light`, reachable
privately at `https://bot-light-herb.zo.computer`. The technical README (`README.md`) has the
architecture, the environment variables and the harness table; `PLAN.md` has the reasoning behind
what was deliberately cut.

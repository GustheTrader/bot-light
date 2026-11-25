import type { HarnessEvent } from './harness.js';

/**
 * The demo harness: a bot that answers without a subscription, a key, a model or a network call.
 *
 * It exists so the app can be opened, clicked and understood before anyone is asked to sign in to
 * anything — first run, a screen recording, a person evaluating whether this is worth their time.
 * It is deterministic and offline on purpose: a demo that fails for an unrelated reason teaches
 * nothing. Its replies say what the real harnesses would do differently.
 */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const LINES = [
  'This is the demo bot: no subscription, no API key, no model behind this sentence.',
  'A real bot here is one adapter process — Codex, Claude Code, Pi, OpenCode or DeepSeek Harness — ' +
    'running your own plan, streaming each step into this window.',
  'Tools show up as their own line. Approvals show up as a card you answer, because a harness that ' +
    'can run shell commands should ask before it does.',
  'When you are ready, open Setup and paste an OpenRouter or Ollama key: the bot keeps working, ' +
    'and the answers stop being canned.',
];

export async function* demoTurn(opts: { input: string; signal: AbortSignal }): AsyncGenerator<HarnessEvent> {
  const said = opts.input.trim();
  const lead = said.length > 120 ? `${said.slice(0, 117)}…` : said;

  const chunks = [
    `You said: "${lead}"\n\n`,
    ...LINES.map((l) => `${l}\n\n`),
  ];

  yield { type: 'response.output_item.added', data: { item: { type: 'function_call', name: 'demo.echo', arguments: JSON.stringify({ title: lead.slice(0, 40) }) } } };
  yield { type: 'response.output_item.done', data: { item: { type: 'function_call', name: 'demo.echo' } } };
  await sleep(120);

  for (const chunk of chunks) {
    if (opts.signal.aborted) return;
    for (const piece of chunk.match(/.{1,24}/gs) ?? []) {
      if (opts.signal.aborted) return;
      yield { type: 'response.output_text.delta', data: { delta: piece } };
      await sleep(8);
    }
  }
}

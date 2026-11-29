import { db, now, botRow, type BotRow } from './db.js';
import { harnessTurn, isHarnessId, type HarnessId } from './harness.js';
import { demoTurn } from './demo.js';
import { profileText, takeProfileChange } from './profile.js';

/**
 * One turn on a bot's harness, shared by the chat route and the Grok bridge. Every caller goes
 * through the bot's serial queue, so a bridge job and a typed message never drive the same ACP
 * session at once: the second waits for the first, the way a person would.
 */

export const STANDING =
  'You are a bot in Bot Light: a small, local chat app for one person, run by an agent harness. ' +
  'Answer in the conversation. When you run commands or edit files, say what you did in one line.';

export type TurnEvent = { type: 'delta'; text: string } | { type: 'tool'; text: string };

export function addRow(bot: Pick<BotRow, 'id' | 'conversation'>, role: string, kind: string, text: string): number {
  return Number(
    db
      .prepare('INSERT INTO rows (bot_id,conversation,role,kind,text,created_at) VALUES (?,?,?,?,?,?)')
      .run(bot.id, bot.conversation, role, kind, text, now()).lastInsertRowid,
  );
}

const queues = new Map<string, Promise<unknown>>();

/** Run fn after whatever this bot is already doing. */
export function inBotQueue<T>(botId: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(botId) ?? Promise.resolve();
  const result = prev.then(fn, fn);
  const settled = result.then(() => {}, () => {});
  queues.set(botId, settled);
  settled.finally(() => { if (queues.get(botId) === settled) queues.delete(botId); });
  return result;
}

export const isBotBusy = (botId: string) => queues.has(botId);

/**
 * Drive one turn. The caller has already written the user's row. Streams events to onEvent,
 * writes the assistant's reply as a row, and returns it. On failure the partial reply is kept
 * and the error is rethrown.
 */
export async function runTurn(
  botId: string,
  input: string,
  opts: { signal: AbortSignal; onEvent?: (ev: TurnEvent) => void | Promise<void> },
): Promise<{ said: string; seq: number | null; steps: number; lastStep: string | null }> {
  // The person left (tab closed, request aborted) while this waited behind another turn: skip it,
  // rather than spend a harness turn nobody will read.
  if (opts.signal.aborted) throw new Error('cancelled before it started');
  // Re-read inside the queue: the harness or conversation may have changed while this waited.
  const bot = botRow(botId);
  if (!bot) throw new Error('no such bot');
  const isDemo = bot.harness === 'demo';
  if (!isDemo && !isHarnessId(bot.harness)) throw new Error(`this bot's harness (${bot.harness}) is not available`);
  const profile = profileText(bot);
  // Settings edited mid-conversation reach the harness on the next turn (see profile.ts).
  const prompt = takeProfileChange(bot.id)
    ? `[Your settings were just updated. From now on:]
${profile}

---

${input}`
    : input;
  let said = '';
  let steps = 0;
  let lastStep: string | null = null;
  try {
    const turn = isDemo
      ? demoTurn({ input: prompt, signal: opts.signal })
      : harnessTurn({
          botId: bot.id,
          harness: bot.harness as HarnessId,
          screenId: null,
          conversation: bot.conversation,
          input: prompt,
          instructions: `${STANDING}

${profile}`,
          effort: bot.effort ?? undefined,
          model: bot.model,
          signal: opts.signal,
        });
    for await (const ev of turn) {
      if (opts.signal.aborted) break;
      const d: any = ev.data;
      if (ev.type === 'response.output_text.delta' && typeof d?.delta === 'string') {
        said += d.delta;
        await opts.onEvent?.({ type: 'delta', text: d.delta });
      } else if (ev.type === 'response.output_item.added' && d?.item?.type === 'function_call') {
        let title = '';
        try {
          title = JSON.parse(d.item.arguments ?? '{}').title ?? '';
        } catch {
          /* the call has no readable arguments */
        }
        const line = `${d.item.name}${title ? ` · ${title}` : ''}`;
        steps++;
        lastStep = line;
        addRow(bot, 'assistant', 'tool', line);
        await opts.onEvent?.({ type: 'tool', text: line });
      }
    }
  } catch (e) {
    if (said) addRow(bot, 'assistant', 'message', said);
    throw e;
  }
  const seq = said ? addRow(bot, 'assistant', 'message', said) : null;
  return { said, seq, steps, lastStep };
}

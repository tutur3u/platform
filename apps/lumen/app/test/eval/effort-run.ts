import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../../src/app';
import { type ChatDetail, type ChatStreamEvent, type ChatThread, observedChat } from '../../src/chat/types';
import type { Fetch } from '../../src/net/pinned-fetch';
import { dispatch } from '../../src/server/router';
import { memoryKeychain } from '../helpers';
import { dataSet, writeSet } from './generate';
import { judge } from './judge';
import type { Kind, Question } from './questions';
import type { Lang } from './world';

/** The most requests of one run, tries that failed included. Each question takes two. */
export const REQUESTS = { google: 24, openai: 10, anthropic: 10 } as const;
export type EffortProvider = keyof typeof REQUESTS;
const HOSTS: Record<EffortProvider, string> = { google: 'generativelanguage.googleapis.com', openai: 'api.openai.com', anthropic: 'api.anthropic.com' };

/** What needs the most thought comes first: two records together, a value that changed, and nothing to be found. */
const PICK: [Kind, Lang][] = [['hop', 'en'], ['hop', 'vi'], ['moved', 'en'], ['unanswerable', 'vi'], ['table', 'en'], ['unanswerable', 'en'], ['moved', 'vi'], ['crosslang', 'en'], ['why', 'vi'], ['order', 'en'], ['budget', 'vi'], ['long', 'en']];

type Way = 'little' | 'default';
type Body = { generationConfig?: { thinkingConfig?: unknown }; reasoning?: unknown; output_config?: unknown; stream?: boolean };
export interface EffortAnswer { way: Way; id: string; kind: Kind; ask: string; answer: string; outcome: string; error?: string; wordMs?: number; ms: number; outputTokens?: number }

/** Takes the wish for little thinking out of a request, and says whether it was there. */
function withoutWish(body: Body) {
  const had = JSON.stringify([body.generationConfig?.thinkingConfig, body.reasoning, body.output_config]).includes('"low"');
  if (body.generationConfig) delete body.generationConfig.thinkingConfig;
  delete body.reasoning;
  delete body.output_config;
  return had;
}

/**
 * Asks a real model the same questions about invented records twice, in new chats: as Lumen asks in Standard, and
 * without the wish for little thinking. Nothing else differs. Only streamed answers go out, so nothing Lumen does beside them costs anything.
 */
export async function compareEffort(options: { provider: EffortProvider; model: string; key: string; questions?: number; fetch?: Fetch; log?: (line: string) => void }) {
  const { provider, model, log = () => {} } = options;
  const root = mkdtempSync(join(tmpdir(), 'lumen-effort-'));
  const answers: EffortAnswer[] = [];
  let way: Way = 'little';
  let requests = 0;
  let unasked = false;
  const watched: Fetch = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.host !== HOSTS[provider] || typeof init.body !== 'string') throw new TypeError('Not part of this comparison');
    const body = JSON.parse(init.body) as Body;
    if (!body.stream && !url.pathname.endsWith(':streamGenerateContent')) throw new TypeError('Not part of this comparison');
    if (requests >= REQUESTS[provider]) throw new TypeError('No requests left');
    const plain = structuredClone(body);
    // Without the wish both ways would be the same, and the money for nothing.
    if (!withoutWish(plain) && !requests) { unasked = true; throw new TypeError('Nothing to compare'); }
    requests += 1;
    return (options.fetch ?? fetch)(input, way === 'little' ? init : { ...init, body: JSON.stringify(plain) });
  };
  const app = openApp(join(root, 'home'), { keychain: memoryKeychain(), logsPath: ':memory:', fetch: watched, localFetch: async () => { throw new TypeError('Not part of this comparison'); } });
  const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;

  async function ask(question: Question): Promise<EffortAnswer> {
    const { id } = await call<ChatThread>('POST', '/api/chat', {});
    const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
    const started = performance.now();
    const since = () => Math.round(performance.now() - started);
    let wordMs: number | undefined;
    let detail: ChatDetail | undefined;
    let error: string | undefined;
    try {
      const response = await call<Response>('POST', `/api/chat/${id}/send`, { question: question.ask, provider, model, thinking: 'standard', locale: question.lang, observed });
      const decoder = new TextDecoder();
      let rest = '';
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
        rest = lines.pop()!;
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line) as ChatStreamEvent | { type: 'error'; code: string };
          if (event.type === 'delta' && event.text.trim()) wordMs ??= since();
          if (event.type === 'done') detail = event.detail;
          if (event.type === 'error') error = event.code;
        }
      }
    } catch (reason) { error = (reason as { code?: string }).code ?? 'failed'; }
    const turn = detail?.turns.at(-1);
    return { way, id: question.id, kind: question.kind, ask: question.ask, answer: turn?.answer ?? '', outcome: turn ? judge(question, turn.answer) : 'failed', error, wordMs, ms: since(), outputTokens: turn?.activity?.speed?.outputTokens };
  }

  try {
    await app.secrets.set(provider, options.key);
    const data = dataSet('work');
    const folder = join(root, 'files');
    writeSet(data, folder);
    await call('POST', '/api/mind/sources', { paths: [folder] });
    await app.mind.run(true);
    const chosen = PICK.slice(0, Math.min(options.questions ?? Infinity, REQUESTS[provider] / 2)).map(([kind, lang]) => data.questions.find((item) => item.kind === kind && item.lang === lang) ?? data.questions.find((item) => item.kind === kind)!);
    for (const [index, question] of chosen.entries()) {
      log(`\n${question.id} (${question.kind}): ${question.ask}`);
      // Each way goes first as often as the other, as the second one can find the start of its request kept by the provider.
      for (way of index % 2 ? ['default', 'little'] as const : ['little', 'default'] as const) {
        const row = await ask(question);
        if (unasked) throw new Error(`Lumen does not ask ${model} for little thinking, so there is nothing to compare. Nothing was sent.`);
        answers.push(row);
        log(`  ${way === 'little' ? 'little thinking' : 'default        '} first word ${row.wordMs ?? '-'} ms, all ${row.ms} ms, ${row.outputTokens ?? '?'} tokens, ${row.outcome}${row.error ? ` (${row.error})` : ''}\n${row.answer.replace(/^/gm, '    ')}`);
        // A wrong key or model name fails every time.
        if (answers.length === 1 && row.error) throw new Error(`The first question failed: ${row.error}`);
      }
    }
    return { answers, requests };
  } finally {
    app.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const middle = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]! : null;

export const summary = (answers: readonly EffortAnswer[], way: Way) => {
  const rows = answers.filter((row) => row.way === way);
  const right = rows.filter(({ outcome }) => outcome === 'correct' || outcome === 'refused').length;
  return { right: `${right}/${rows.length}`, middleFirstWordMs: middle(rows.flatMap(({ wordMs }) => wordMs ?? [])), middleAllMs: middle(rows.filter(({ error }) => !error).map(({ ms }) => ms)), outputTokens: rows.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0) };
};

if (import.meta.main) {
  const { parseArgs } = await import('node:util');
  const { values } = parseArgs({ options: { provider: { type: 'string' }, model: { type: 'string' }, questions: { type: 'string' } } });
  const key = (await Bun.stdin.text()).trim();
  const provider = values.provider as EffortProvider;
  const questions = values.questions === undefined ? undefined : Number(values.questions);
  if (!Object.hasOwn(REQUESTS, provider ?? '') || !values.model || !key || (questions !== undefined && !(Number.isInteger(questions) && questions > 0))) {
    console.error('Usage: <the key on standard input> | bun test/eval/effort-run.ts --provider google|openai|anthropic --model <id> [--questions 5]');
    process.exit(2);
  }
  try {
    const { answers, requests } = await compareEffort({ provider, model: values.model, key, questions, log: (line) => console.log(line.replaceAll(key, '[key]')) });
    console.log(`\n${requests} requests\n${JSON.stringify({ little: summary(answers, 'little'), default: summary(answers, 'default') }, null, 2)}`);
  } catch (error) {
    console.error(String(error instanceof Error ? error.message : error).replaceAll(key, '[key]'));
    process.exit(1);
  }
}

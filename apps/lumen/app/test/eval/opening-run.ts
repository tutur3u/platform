import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../../src/app';
import { type ChatDetail, type ChatStreamEvent, type ChatThread, observedChat } from '../../src/chat/types';
import { readMemory } from '../../src/local-ai/machine';
import type { Fetch } from '../../src/net/pinned-fetch';
import { questionLanguage } from '../../src/generate/ask-totals';
import { judgeOpening } from '../../src/generate/opening';
import { CHAT_LOOKUPS } from '../../src/lookups/types';
import { dispatch } from '../../src/server/router';
import { memoryKeychain } from '../helpers';
import { dataSet, writeSet } from './generate';
import { judge, supports } from './judge';
import { LARGE_ASKS, largeProject, scoreLarge } from './large';
import type { Lang } from './world';

/** The most requests of one run, tries that failed included, and the most that may be asked for. */
export const REQUESTS = 40;
export const MOST = 80;
/** How often each question is asked in each way. */
export const ROUNDS = 3;
/** What one question can take in both ways: the answer with every round of lookups, and the first message. */
const PAIR = 2 * (CHAT_LOOKUPS.rounds + 1) + 1;
const HOSTS = { google: ['generativelanguage.googleapis.com'], openai: ['api.openai.com'], anthropic: ['api.anthropic.com'], lmstudio: ['localhost:1234', '127.0.0.1:1234'], ollama: ['localhost:11434', '127.0.0.1:11434'] } as const;
export type OpeningProvider = keyof typeof HOSTS;
export const isLocal = (provider: OpeningProvider) => provider === 'lmstudio' || provider === 'ollama';

/** Which way goes first changes, as the second one can find the start of its request kept by the provider. */
const orderOf = (at: number) => at % 2 ? ['before', 'after'] as const : ['after', 'before'] as const;
/** The middle one of what was measured. */
export const middle = (values: readonly (number | undefined)[]) => {
  const known = values.filter((value) => value !== undefined).sort((a, b) => a - b);
  return known.length ? known.length % 2 ? known[known.length >> 1] : Math.round((known[known.length / 2 - 1]! + known[known.length / 2]!) / 2) : undefined;
};
const BROAD: Record<Lang, string> = {
  en: 'Compare all our projects: which openings were moved, to which date, and what was the reason for each?',
  vi: 'So sánh tất cả các dự án: dự án nào bị dời ngày khai trương, dời sang ngày nào, và vì lý do gì?',
};

export interface OpeningAnswer {
  way: 'before' | 'after'; ask: string; opening?: string; /** What became of the first message, and what the model wrote for it. */ fate?: string; wrote?: string; answer: string; error?: string;
  /** Right facts of those there are, such as 11 of 12. */
  right: number; of: number;
  records?: number; requests: number; costUsd?: number | null;
  /** From sending to the first message, the first word of the answer, and its end. */
  openingMs?: number; wordMs?: number; ms: number;
}

/** The words in a streamed reply, wherever the provider puts them. Its thinking is not among them. */
export function wordsOf(raw: string) {
  return raw.split('\n').filter((line) => line.startsWith('data: {')).map((line) => {
    let event;
    try { event = JSON.parse(line.slice(6)); } catch { return ''; }
    if (event.type === 'response.output_text.delta') return event.delta as string;
    if (event.type === 'content_block_delta') return (event.delta?.text ?? '') as string;
    return (event.candidates?.[0]?.content?.parts?.filter((part: { thought?: boolean }) => !part.thought).map((part: { text?: string }) => part.text ?? '').join('')
      ?? event.choices?.[0]?.delta?.content ?? '') as string;
  }).join('');
}

/**
 * Asks a real model the same questions about invented records in new chats, some times with the short first message and
 * as often without it. Nothing else differs, so `before` is what a person waited for until now. Only streamed answers go out.
 */
export async function compareOpening(options: { provider: OpeningProvider; model: string; key?: string; large?: boolean; requests?: number; rounds?: number; fetch?: Fetch; log?: (line: string) => void }) {
  const { provider, model, rounds = ROUNDS, log = () => {} } = options;
  const limit = Math.min(options.requests ?? REQUESTS, MOST);
  const local = isLocal(provider);
  const hosts: readonly string[] = HOSTS[provider];
  const base = options.fetch ?? fetch;
  const root = mkdtempSync(join(tmpdir(), 'lumen-opening-'));
  let requests = 0;
  /** The reply to the request for a first message, as it came in. */
  let first: { raw: string; whole: boolean; doneMs?: number } | undefined;
  const shut: Fetch = async () => { throw new TypeError('Not part of this comparison'); };
  const watched: Fetch = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (!hosts.includes(url.host)) throw new TypeError('Not part of this comparison');
    // A server on this computer is also asked for its models, which is not a question.
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as { stream?: boolean; messages?: unknown } : {};
    if (local && !body.messages) return base(input, init);
    if (!body.stream && !url.pathname.endsWith(':streamGenerateContent')) throw new TypeError('Not part of this comparison');
    if (requests >= limit) throw new TypeError('No requests left');
    requests += 1;
    const response = await base(input, init);
    // An older server on this computer without this route ran no model, and is asked at the next one.
    if (local && response.status === 404) requests -= 1;
    if (!String(init.body).includes('Name what has to be looked up for it') || !response.ok) return response;
    const seen = first = { raw: '', whole: false } as NonNullable<typeof first>;
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of response.clone().body as unknown as AsyncIterable<Uint8Array>) seen.raw += decoder.decode(chunk, { stream: true });
      seen.whole = true;
      seen.doneMs = performance.now();
    })().catch(() => {});
    return response;
  };
  const app = openApp(join(root, 'home'), { keychain: memoryKeychain(), logsPath: ':memory:', fetch: local ? shut : watched, localFetch: local ? watched : shut, ...(local && !options.fetch && { localMemory: readMemory }) });
  // This run has a limit of its own. With the one of the day, a model without a known price would get no first message.
  app.mind.configure({ aiDailyUsd: null });
  const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;

  async function ask(way: OpeningAnswer['way'], question: string, locale: Lang, score: (answer: string) => [number, number]): Promise<OpeningAnswer> {
    const { id } = await call<ChatThread>('POST', '/api/chat', {});
    const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
    const already = requests;
    first = undefined;
    const started = performance.now();
    const since = () => Math.round(performance.now() - started);
    let opening: string | undefined;
    let openingMs: number | undefined;
    let wordMs: number | undefined;
    let ms: number | undefined;
    let detail: ChatDetail | undefined;
    let error: string | undefined;
    try {
      const response = await call<Response>('POST', `/api/chat/${id}/send`, { question, provider, model, thinking: 'standard', locale, observed, ...(way === 'after' && { opening: true }) });
      const decoder = new TextDecoder();
      let rest = '';
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
        rest = lines.pop()!;
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line) as ChatStreamEvent | { type: 'error'; code: string };
          if (event.type === 'opening') { opening = event.text; openingMs = since(); }
          if (event.type === 'delta' && event.text.trim()) wordMs ??= since();
          if (event.type === 'done') { detail = event.detail; ms = since(); }
          if (event.type === 'error') error = event.code;
        }
      }
    } catch (reason) { error = (reason as { code?: string }).code ?? 'failed'; }
    const turn = detail?.turns.at(-1);
    const seen = first as { raw: string; whole: boolean; doneMs?: number } | undefined;
    const wrote = seen && wordsOf(seen.raw).trim();
    const judged = wrote ? judgeOpening(wrote, question, questionLanguage(question, locale)) : undefined;
    const readyMs = seen?.doneMs && Math.round(seen.doneMs - started);
    const fate = way === 'before' ? undefined : opening ? 'shown' : !seen ? 'refused by the provider' : !seen.whole ? 'not finished when the answer was'
      : judged?.held ? `held back: ${judged.held}` : !judged ? 'nothing written' : wordMs !== undefined && readyMs! >= wordMs ? 'the answer was first' : 'not shown, reason not known';
    const [right, of] = score(turn?.answer ?? '');
    return { way, ask: question, opening, ...(fate && { fate: `${fate}${readyMs ? `, written after ${readyMs} ms` : ''}`, wrote }), answer: turn?.answer ?? '', error, right, of, requests: requests - already,
      records: turn?.activity?.steps.find(({ kind }) => kind === 'context')?.count, costUsd: turn?.usage?.costUsd, openingMs, wordMs, ms: ms ?? since() };
  }

  try {
    app.store.setSetting('mind.ai', 'false');
    app.store.setSetting('embeddings.provider', 'off');
    if (options.key) await app.secrets.set(provider, options.key);
    const data = dataSet('work');
    const { docs } = options.large ? largeProject() : data;
    const folder = join(root, 'files');
    writeSet({ docs }, folder);
    await call('POST', '/api/mind/sources', { paths: [folder] });
    await app.mind.run(true);
    const facts = data.questions.filter(({ kind }) => kind === 'moved' || kind === 'why');
    const broad = (answer: string): [number, number] => [facts.filter((fact) => supports(fact, answer)).length, facts.length];
    const easy = data.questions.find(({ kind, lang }) => kind === 'moved' && lang === 'en')!;
    const asked: [string, Lang, typeof broad][] = options.large ? [[LARGE_ASKS.en, 'en', scoreLarge], [LARGE_ASKS.vi, 'vi', scoreLarge]] : [[BROAD.en, 'en', broad], [BROAD.vi, 'vi', broad], [easy.ask, 'en', (answer) => [judge(easy, answer) === 'correct' ? 1 : 0, 1]]];
    const answers: OpeningAnswer[] = [];
    let left = false;
    for (let round = 0; round < rounds; round++) for (const [index, [question, lang, score]] of asked.entries()) {
      // Both ways or none, so that the numbers stay comparable.
      if (limit - requests < (local ? 3 : PAIR)) { left = true; continue; }
      log(`\n${round + 1}. ${question}`);
      for (const way of orderOf(round + index)) {
        const row = await ask(way, question, lang, score);
        answers.push(row);
        log(`  ${way.padEnd(6)} first message ${row.openingMs ?? '-'} ms, first word ${row.wordMs ?? '-'} ms, end ${row.ms} ms, ${row.right} of ${row.of} right, ${row.records ?? '?'} records, ${row.requests} requests, US$ ${row.costUsd ?? '?'}${row.error ? ` (${row.error})` : ''}`);
        if (row.fate) log(`    [first message] ${row.fate}: ${row.wrote?.replace(/\s*\n\s*/g, ' | ') || '-'}`);
        // Every answer stays readable, but only the first of each way is shown as a whole.
        if (!round) log(row.answer.replace(/^/gm, '    '));
        // A wrong key or model name fails every time.
        if (answers.length === 1 && row.error) throw new Error(`The first question failed: ${row.error}`);
      }
    }
    if (left) log(`\nNot every round was asked: ${limit} requests is the limit.`);
    return { answers, requests };
  } finally {
    app.close();
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { parseArgs } = await import('node:util');
  const { values } = parseArgs({ options: { provider: { type: 'string' }, model: { type: 'string' }, large: { type: 'boolean' }, requests: { type: 'string' } } });
  const most = values.requests === undefined ? undefined : Number(values.requests);
  const provider = values.provider as OpeningProvider;
  const known = Object.hasOwn(HOSTS, provider ?? '');
  const key = known && !isLocal(provider) ? (await Bun.stdin.text()).trim() : undefined;
  if (!known || !values.model || key === '' || (most !== undefined && !(Number.isInteger(most) && most > 0 && most <= MOST))) {
    console.error(`Usage: <the key on standard input> | bun test/eval/opening-run.ts --provider google|openai|anthropic --model <id> [--large] [--requests up to ${MOST}]\n       bun test/eval/opening-run.ts --provider lmstudio|ollama --model <id>`);
    process.exit(2);
  }
  const safe = (text: string) => key ? text.replaceAll(key, '[key]') : text;
  try {
    const { answers, requests } = await compareOpening({ provider, model: values.model, key, large: values.large, requests: most, log: (line) => console.log(safe(line)) });
    console.log(`\n${requests} requests`);
    console.log('The middle of each number, by question and way:');
    const groups = Map.groupBy(answers, ({ ask, way }) => `${ask} ${way}`);
    console.table([...groups.values()].map((rows) => ({ question: rows[0]!.ask.slice(0, 24), way: rows[0]!.way, asked: rows.length, shown: rows.filter(({ opening }) => opening).length,
      openingMs: middle(rows.map((row) => row.openingMs)), wordMs: middle(rows.map((row) => row.wordMs)), ms: middle(rows.map((row) => row.ms)),
      right: `${rows.map((row) => row.right).join(' ')} of ${rows[0]!.of}`, records: middle(rows.map((row) => row.records)), requests: middle(rows.map((row) => row.requests)), costUsd: rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0) / rows.length })));
  } catch (error) {
    console.error(safe(String(error instanceof Error ? error.message : error)));
    process.exit(1);
  }
}

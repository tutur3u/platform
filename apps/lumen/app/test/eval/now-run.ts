import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../../src/app';
import type { Fetch } from '../../src/net/pinned-fetch';
import { memoryKeychain } from '../helpers';
import { holds } from './judge';
import { CASES, judgeNow, type NowCase, type NowOutcome, openWorld } from './now';

export interface NowOptions {
  model: string;
  provider?: 'lmstudio' | 'ollama';
  baseURL?: string;
  /** How Ask finds evidence, as chosen in Settings. */
  method?: string;
  cases?: readonly NowCase[];
  /** Replaced in tests. */
  localFetch?: Fetch;
  log?: (line: string) => void;
}
export interface NowAnswer { id: string; kind: string; lang: string; ask: string; answer: string; outcome: NowOutcome | 'failed'; error?: string; sent: boolean; cited: string[]; prompt: string; ms: number }

/** Asks each question in a fresh Lumen that thinks it is 23 December 2026, one at a time. */
export async function evaluateNow(options: NowOptions): Promise<NowAnswer[]> {
  const provider = options.provider ?? 'lmstudio';
  const answers: NowAnswer[] = [];
  for (const item of options.cases ?? CASES) {
    const home = mkdtempSync(join(tmpdir(), 'lumen-now-'));
    let prompt = '';
    const base = options.localFetch ?? fetch;
    const watch: Fetch = (input, init) => {
      if (typeof init?.body === 'string' && String(input instanceof Request ? input.url : input).endsWith('/chat/completions')) {
        prompt = (JSON.parse(init.body).messages as { content: string }[]).map(({ content }) => content).join('\n\n');
      }
      return base(input, init);
    };
    const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: watch, localCommand: !options.localFetch } as AppOptions);
    try {
      if (options.baseURL) app.store.setSetting(`local.${provider}.baseURL`, options.baseURL);
      if (options.method) app.store.setSetting('retrieval.method', options.method);
      openWorld(app, item.lang, item.world);
      const started = performance.now();
      let answer = '';
      let cited: string[] = [];
      let error: string | undefined;
      try {
        const reply = await app.generation.ask({ provider, model: options.model, question: item.ask, locale: item.lang });
        answer = reply.answer;
        cited = reply.sources.map(({ title }) => title);
      } catch (reason) { error = (reason as { code?: string }).code ?? String(reason); }
      const row: NowAnswer = { id: item.id, kind: item.kind, lang: item.lang, ask: item.ask, answer, outcome: error ? 'failed' : judgeNow(item, answer), ...(error ? { error } : {}),
        sent: item.needs.every((text) => holds(prompt, { text })), cited, prompt, ms: Math.round(performance.now() - started) };
      answers.push(row);
      options.log?.(`${row.id} ${row.kind} ${row.outcome}${error ? ` (${error})` : ''} sent=${row.sent} ${row.ms} ms`);
    } finally {
      app.close();
      rmSync(home, { recursive: true, force: true });
    }
  }
  return answers;
}

if (import.meta.main) {
  const { parseArgs } = await import('node:util');
  const { values } = parseArgs({ options: { model: { type: 'string' }, provider: { type: 'string', default: 'lmstudio' }, url: { type: 'string' }, method: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' } } });
  if (!values.model) {
    console.error('Usage: bun test/eval/now-run.ts --model <id> [--provider lmstudio|ollama] [--url http://localhost:1234/v1] [--method classic|hybrid] [--only en-01,vi-01] [--out file.json]');
    process.exit(2);
  }
  const only = values.only?.split(',');
  const answers = await evaluateNow({ model: values.model, provider: values.provider as 'lmstudio', baseURL: values.url, method: values.method,
    cases: only ? CASES.filter(({ id }) => only.includes(id)) : CASES, log: (line) => console.log(line) });
  if (values.out) writeFileSync(values.out, JSON.stringify(answers, null, 2));
  const right = (rows: NowAnswer[]) => `${rows.filter(({ outcome }) => outcome === 'correct').length}/${rows.length}`;
  console.log(JSON.stringify({ correct: right(answers), plain: right(answers.filter(({ kind }) => kind === 'plain')), aboutTime: right(answers.filter(({ kind }) => kind !== 'plain')),
    en: right(answers.filter(({ lang }) => lang === 'en')), vi: right(answers.filter(({ lang }) => lang === 'vi')) }));
}

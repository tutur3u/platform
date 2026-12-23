import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../../src/app';
import type { Fetch } from '../../src/net/pinned-fetch';
import { memoryKeychain } from '../helpers';
import { holds } from './judge';
import { judgeOrganizations, ORGANIZATION_CASES, type OrganizationCase, type OrganizationOutcome, openOrganizations } from './organizations';

export interface OrganizationRun {
  model: string;
  provider?: 'lmstudio' | 'ollama';
  baseURL?: string;
  method?: string;
  rounds?: number;
  /** Replaced in tests. */
  localFetch?: Fetch;
  log?: (line: string) => void;
}
export interface OrganizationAnswer extends Pick<OrganizationCase, 'id' | 'lang' | 'kind' | 'ask' | 'expected'> {
  round: number; answer: string; outcome: OrganizationOutcome | 'failed'; error?: string; sent: boolean; /** For a fact only the other organization has: whether the answer names that one. */ elsewhere?: boolean; cited: string[]; prompt: string; ms: number;
}

/** Asks each question in a fresh Lumen, one at a time. */
export async function evaluateOrganizations(options: OrganizationRun): Promise<OrganizationAnswer[]> {
  const provider = options.provider ?? 'lmstudio';
  const answers: OrganizationAnswer[] = [];
  for (let round = 1; round <= (options.rounds ?? 1); round += 1) for (const item of ORGANIZATION_CASES) {
    const home = mkdtempSync(join(tmpdir(), 'lumen-organizations-'));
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
      openOrganizations(app, item.linked);
      const started = performance.now();
      let answer = '';
      let cited: string[] = [];
      let error: string | undefined;
      try {
        const reply = await app.generation.ask({ provider, model: options.model, question: item.ask, locale: item.lang });
        answer = reply.answer;
        cited = reply.sources.map(({ title }) => title);
      } catch (reason) { error = (reason as { code?: string }).code ?? String(reason); }
      const { id, lang, kind, ask, expected } = item;
      const row: OrganizationAnswer = { id, lang, kind, ask, expected, round, answer, outcome: error ? 'failed' : judgeOrganizations(item, answer), ...(error ? { error } : {}),
        sent: item.needs.every((text) => holds(prompt, { text })), ...(item.elsewhere && { elsewhere: item.elsewhere.some((value) => holds(answer, value)) }), cited, prompt, ms: Math.round(performance.now() - started) };
      answers.push(row);
      options.log?.(`${round} ${id} ${kind} ${row.outcome}${error ? ` (${error})` : ''} sent=${row.sent}${row.elsewhere === undefined ? '' : ` elsewhere=${row.elsewhere}`} ${row.ms} ms: ${answer.replace(/\s+/g, ' ').slice(0, 300)}`);
    } finally {
      app.close();
      rmSync(home, { recursive: true, force: true });
    }
  }
  return answers;
}

if (import.meta.main) {
  const { parseArgs } = await import('node:util');
  const { values } = parseArgs({ options: { model: { type: 'string' }, provider: { type: 'string', default: 'lmstudio' }, url: { type: 'string' }, method: { type: 'string' }, rounds: { type: 'string', default: '1' }, out: { type: 'string' } } });
  if (!values.model) {
    console.error('Usage: bun test/eval/organizations-run.ts --model <id> [--provider lmstudio|ollama] [--url http://localhost:1234/v1] [--method classic|hybrid] [--rounds n] [--out file.json]');
    process.exit(2);
  }
  const answers = await evaluateOrganizations({ model: values.model, provider: values.provider as 'lmstudio', baseURL: values.url, method: values.method, rounds: Number(values.rounds), log: (line) => console.log(line) });
  if (values.out) writeFileSync(values.out, JSON.stringify(answers, null, 2));
  console.log(JSON.stringify(Object.fromEntries((['correct', 'read', 'missed', 'wrong', 'failed'] as const).map((outcome) => [outcome, answers.filter((item) => item.outcome === outcome).length]))));
}

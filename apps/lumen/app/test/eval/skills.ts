import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../../src/app';
import { type ChatDetail, type ChatThread, observedChat } from '../../src/chat/types';
import type { Fetch } from '../../src/net/pinned-fetch';
import { dispatch } from '../../src/server/router';
import { builtinId } from '../../src/studio/builtin';
import type { ChatChoices } from '../../src/studio/types';
import { memoryKeychain } from '../helpers';
import { holds, refuses } from './judge';
import { NOTES, SKILL_QUESTIONS, type SkillQuestion } from './skill-questions';

/** Asked without a skill, with the one that fits, and with the model choosing from the list. */
export const VARIANTS = ['none', 'skill', 'auto'] as const;
export type Variant = typeof VARIANTS[number];

export interface SkillOptions {
  model: string; provider?: 'lmstudio' | 'ollama'; baseURL?: string; limit?: number;
  variants?: readonly Variant[]; localFetch?: Fetch; log?: (line: string) => void;
}

/** Vietnamese ways to say it that the shared judge does not read. Kept here so its older scores stay comparable. */
const NOT_RECORDED = /(?:không|chưa) (?:hề )?(?:cho biết|nhắc|nói)|thiếu thông tin/iu;

export function score(question: SkillQuestion, reply: string) {
  // A citation is not a number the answer gives.
  const answer = reply.replace(/\[\d+\]/g, '');
  const missing = question.accept.filter((group) => !group.some((value) => holds(answer, value)));
  const wrong = (question.reject ?? []).filter((value) => holds(answer, value));
  const table = /^\s*\|?\s*:?-{3,}:?\s*\|/m.test(answer);
  const right = Boolean(answer.trim()) && !missing.length && !wrong.length && (question.accept.length > 0 || refuses(answer) || NOT_RECORDED.test(answer.normalize('NFC')));
  // The shape is counted apart, so a skill cannot win on layout alone.
  return { right, missing, wrong, ...(question.table ? { table } : {}) };
}

export interface SkillAnswer extends Pick<SkillQuestion, 'id' | 'lang' | 'skill'>, Partial<ReturnType<typeof score>> {
  variant: Variant; right: boolean; answer: string; ms: number; inputTokens?: number | null; error?: string;
}

/** Every question in a new chat that may use only its own records, once for each variant. */
export async function compareSkills(options: SkillOptions) {
  const home = mkdtempSync(join(tmpdir(), 'lumen-skills-'));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: options.localFetch ?? fetch, localCommand: !options.localFetch } as AppOptions);
  const provider = options.provider ?? 'lmstudio';
  const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as Promise<T>;
  const send = async (id: string, question: SkillQuestion) => {
    const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
    const response = await call<Response>('POST', `/api/chat/${id}/send`, { question: question.ask, provider, model: options.model, locale: question.lang, observed });
    const events = (await response.text()).split('\n').filter(Boolean).map((line) => JSON.parse(line) as { type: string; code?: string; detail?: ChatDetail });
    const turn = events.find((event) => event.type === 'done')?.detail?.turns.at(-1);
    if (!turn) throw new Error(events.find((event) => event.type === 'error')?.code ?? 'no answer');
    return turn;
  };
  try {
    if (options.baseURL) await call('PUT', `/api/local-providers/${provider}`, { baseURL: options.baseURL });
    const keys = Object.keys(NOTES);
    const saved = app.store.createRecords('default-notes', Object.values(NOTES), 'user');
    const ids = Object.fromEntries(keys.map((key, at) => [key, saved[at]!.id]));
    const answers: SkillAnswer[] = [];
    for (const question of SKILL_QUESTIONS.slice(0, options.limit)) {
      for (const variant of options.variants ?? VARIANTS) {
        const started = performance.now();
        const { id } = await call<ChatThread>('POST', '/api/chat', { scope: { kind: 'records', ids: question.notes.map((key) => ids[key]) } });
        if (variant !== 'none') {
          const path = `/api/studio/chat/${id}`;
          const { revision, chatRevision } = await call<ChatChoices>('GET', path);
          await call('PUT', path, { revision, chatRevision, ids: [builtinId(variant === 'auto' ? 'auto' : question.skill)], locale: question.lang });
        }
        const base = { id: question.id, lang: question.lang, skill: question.skill, variant };
        try {
          const turn = await send(id, question);
          answers.push({ ...base, ...score(question, turn.answer), ms: Math.round(performance.now() - started), inputTokens: turn.usage?.inputTokens ?? null, answer: turn.answer });
        } catch (error) {
          answers.push({ ...base, right: false, error: String(error), ms: Math.round(performance.now() - started), answer: '' });
        }
        const last = answers.at(-1)!;
        options.log?.(`${last.id} ${last.skill} ${last.variant} ${last.error ?? (last.right ? 'right' : 'wrong')} ${last.ms} ms`);
      }
    }
    const tally = (rows: typeof answers) => Object.fromEntries((options.variants ?? VARIANTS).map((variant) => {
      const mine = rows.filter((row) => row.variant === variant);
      return [variant, `${mine.filter((row) => row.right).length}/${mine.length}`];
    }));
    const by = (key: 'lang' | 'skill') => Object.fromEntries([...new Set(answers.map((row) => row[key]))].map((value) => [value, tally(answers.filter((row) => row[key] === value))]));
    const open = new Set(SKILL_QUESTIONS.filter((question) => !question.accept.length).map((question) => question.id));
    return { summary: { all: tally(answers), byLanguage: by('lang'), bySkill: by('skill'), noAnswerInRecords: tally(answers.filter((row) => open.has(row.id))) }, answers };
  } finally {
    app.close();
    rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { parseArgs } = await import('node:util');
  const { values } = parseArgs({ options: {
    model: { type: 'string' }, provider: { type: 'string', default: 'lmstudio' }, url: { type: 'string' }, limit: { type: 'string' },
    variants: { type: 'string', default: VARIANTS.join(',') }, out: { type: 'string' },
  } });
  const variants = VARIANTS.filter((variant) => values.variants.split(',').includes(variant));
  if (!values.model || !variants.length) {
    console.error('Usage: bun test/eval/skills.ts --model <id> [--provider lmstudio|ollama] [--url http://localhost:1234/v1] [--variants none,skill,auto] [--limit n] [--out file.json]');
    process.exit(2);
  }
  const result = await compareSkills({ model: values.model, provider: values.provider as 'lmstudio', baseURL: values.url, variants,
    limit: values.limit ? Number(values.limit) : undefined, log: (line) => console.log(line) });
  if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result.summary, null, 2));
}

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AppOptions, openApp } from '../../src/app';
import { type ChatDetail, type ChatThread, observedChat } from '../../src/chat/types';
import type { Brief } from '../../src/mind/types';
import type { ModelSettings } from '../../src/local-ai/model-options';
import { mergeModelSettings, saveModelSettings } from '../../src/local-ai/model-settings';
import type { Fetch } from '../../src/net/pinned-fetch';
import { dispatch } from '../../src/server/router';
import { memoryKeychain } from '../helpers';
import { countSet } from './counts';
import { type DataSet, writeSet } from './generate';
import { extrasOf, holds, judge, type Outcome, SCORER, supports } from './judge';
import { languageOf, languageSet } from './language';
import type { Question } from './questions';
import { draftRecords } from './records';
import { partsOf } from './sets';

export interface EvalOptions {
  model: string;
  provider?: 'lmstudio' | 'ollama';
  baseURL?: string;
  /** A person's own choices in Settings, such as the way Ask finds evidence. */
  settings?: Record<string, unknown>;
  /** The model's own settings, as saved in Settings, Local AI. */
  modelSettings?: ModelSettings;
  /** Replaced in tests. */
  localFetch?: Fetch;
  /** A downloaded embedding model folder to use. Without one, Ask runs as on a Mac that skipped the download. */
  models?: string;
  limit?: number;
  understand?: number;
  /** How many of the record drafts to ask for. */
  generate?: number;
  log?: (line: string) => void;
}

export interface Answer {
  id: string; kind: Question['kind']; lang: string; ask: string; answer: string; error?: string; outcome: Outcome | 'failed';
  /** Whether the text sent to the model held the fact at all. */
  sent: boolean | null;
  promptChars: number; cited: number; supported: number; firstMs: number | null; ms: number;
  /** Not in the outcome: another language than asked for, and what was added without being asked for. */
  wrongLanguage: boolean; remarks: string[]; wrongSums: number[];
}

export interface Links { made: number; right: number; wrong: string[]; expected: number; found: number }

const share = (part: number, whole: number) => whole ? Math.round(part / whole * 1_000) / 10 : null;
const middle = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]! : null;

export async function evaluate(data: DataSet, options: EvalOptions) {
  const log = options.log ?? (() => {});
  const root = mkdtempSync(join(tmpdir(), 'lumen-eval-'));
  const home = join(root, 'home');
  const folder = join(root, 'files');
  writeSet(data, folder);
  const base = options.localFetch ?? fetch;
  let prompt = '';
  const watch: Fetch = (input, init) => {
    if (typeof init?.body === 'string' && String(input instanceof Request ? input.url : input).endsWith('/chat/completions')) prompt = init.body;
    return base(input, init);
  };
  mkdirSync(home, { recursive: true });
  if (options.models) symlinkSync(options.models, join(home, 'models'));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: watch, localCommand: !options.localFetch } as AppOptions);
  const provider = options.provider ?? 'lmstudio';
  const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as Promise<T>;
  const time: Record<string, number> = {};
  const timed = async <T>(name: string, work: () => Promise<T>) => {
    const started = performance.now();
    try { return await work(); } finally { time[name] = Math.round(performance.now() - started); }
  };
  try {
    if (options.baseURL) await call('PUT', `/api/local-providers/${provider}`, { baseURL: options.baseURL });
    await call('PUT', '/api/settings', { values: { 'default.ask.provider': provider, 'default.ask.model': options.model, ...options.settings } });

    if (options.modelSettings) saveModelSettings(app.store, provider, options.model, options.modelSettings);

    // 1. Import: the same folder connection and background pass a person starts.
    await call('POST', '/api/mind/sources', { paths: [folder] });
    await timed('importAndLinkMs', () => app.mind.run(true));
    const records = app.db.query("SELECT f.path, f.record_id AS id, r.data FROM mind_files f JOIN records r ON r.id = f.record_id WHERE f.state = 'done'")
      .all() as { path: string; id: string; data: string }[];
    const pathOf = new Map(records.map((row) => [row.id, row.path.normalize('NFC')]));
    const textOf = new Map(records.map((row) => [row.path.normalize('NFC'), String(JSON.parse(row.data).text ?? '')]));
    const all = app.store.listCollections().reduce((sum, item) => sum + item.count, 0);
    for (const question of data.questions) if (question.kind === 'library') question.accept = [[{ number: all }]];
    const answerable = data.questions.filter((question) => question.accept.length);
    // No model can answer these: the import kept only the start of the file that holds the fact.
    const cut = answerable.filter((question) => question.kind !== 'library' && ![...textOf.values()].some((text) => supports(question, text))).map((question) => question.id);
    const kept = answerable.length - cut.length;
    log(`imported ${records.length}/${data.docs.length} files, ${kept}/${answerable.length} facts still in the text`);

    // 2. Search: does typing the project's name find every file about it?
    let searched = 0;
    let searchHits = 0;
    await timed('searchMs', async () => {
      for (const doc of data.docs.filter((item) => item.about.length === 1 && item.path.startsWith('projects/'))) {
        const name = doc.path.replace(/^.*\/|\.md$/g, '').replace(/^Kế hoạch | plan| \(.*\)$/g, '').replace(/ \(.*$/, '');
        const found = await call<{ records: { id: string }[] }>('GET', `/api/collections/mind-library/records?limit=200&search=${encodeURIComponent(name)}`);
        const paths = new Set(found.records.map((record) => pathOf.get(record.id)));
        const wanted = data.docs.filter((item) => item.about.length === 1 && item.about[0] === doc.about[0]);
        searched += wanted.length;
        searchHits += wanted.filter((item) => paths.has(item.path.normalize('NFC'))).length;
      }
    });

    let embeddings: unknown = 'off';
    if (options.models) {
      app.store.setSetting('embeddings.builtin.consent', 'true');
      embeddings = await timed('embedMs', async () => {
        let result = await call<{ indexed: number; total: number }>('POST', '/api/embeddings/index', {});
        for (let round = 0; round < 20 && result.indexed; round += 1) result = await call('POST', '/api/embeddings/index', {});
        return call('GET', '/api/embeddings/status');
      }).catch((error) => String(error));
    }

    // 3. Ask, each question in a new chat over the whole workspace, as the app opens one.
    const answers: Answer[] = [];
    for (const question of data.questions.slice(0, options.limit)) {
      const { id } = await call<ChatThread>('POST', '/api/chat', {});
      const observed = observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`));
      prompt = '';
      const started = performance.now();
      let firstMs: number | null = null;
      let detail: ChatDetail | undefined;
      let error: string | undefined;
      const response = await call<Response>('POST', `/api/chat/${id}/send`, { question: question.ask, provider, model: options.model, locale: question.interface ?? question.lang, observed })
        .catch((reason) => { error = reason.code ?? String(reason); return null; });
      if (response) {
        let rest = '';
        const decoder = new TextDecoder();
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          rest += decoder.decode(chunk, { stream: true });
          const lines = rest.split('\n');
          rest = lines.pop()!;
          for (const line of lines.filter(Boolean)) {
            const event = JSON.parse(line);
            if (event.type === 'delta') firstMs ??= Math.round(performance.now() - started);
            if (event.type === 'done') detail = event.detail;
            if (event.type === 'error') error = event.code;
          }
        }
      }
      const turn = detail?.turns.at(-1);
      const sources = (turn?.sources ?? []).map((source) => textOf.get(pathOf.get(source.id) ?? '') ?? '');
      const row: Answer = {
        id: question.id, kind: question.kind, lang: question.lang, ask: question.ask, answer: turn?.answer ?? '', ...(error ? { error } : {}),
        outcome: turn ? judge(question, turn.answer) : 'failed',
        sent: question.accept.length ? holdsAll(question, prompt) : null, promptChars: prompt.length,
        cited: sources.length, supported: question.accept.length ? sources.filter((text) => supports(question, text)).length : 0,
        firstMs, ms: Math.round(performance.now() - started),
        ...extrasOf(question.ask, turn?.answer ?? '', prompt),
        wrongLanguage: question.answerIn !== null && Boolean(turn) && (languageOf(turn!.answer) ?? question.lang) !== (question.answerIn ?? question.lang),
      };
      answers.push(row);
      log(`${row.id} ${row.kind} ${row.lang} ${row.outcome}${error ? ` (${error})` : ''} sent=${row.sent} cited=${row.supported}/${row.cited} ${row.ms} ms`);
    }

    // 4. Generate: records that fit a collection's fields.
    const drafts = options.generate ? await draftRecords(app, provider, options.model, (path, body) => call('POST', path, body), options.generate) : undefined;
    if (drafts) log(`records ${drafts.fitTheFields}/${drafts.asked} fit, ${drafts.failed} failed`);

    // 5. The background model pass: a summary of the workspace, links it is sure of and links it proposes.
    const passes: { ok: boolean; ms: number; error: string | null }[] = [];
    if (options.understand) {
      await call('PUT', '/api/mind/settings', { ai: true, aiDaily: 100, autonomy: 'clear' });
      for (let round = 0; round < options.understand; round += 1) {
        const started = performance.now();
        await app.mind.run(true);
        const { lastError } = app.mind.status().ai;
        passes.push({ ok: !lastError, ms: Math.round(performance.now() - started), error: lastError });
      }
    }
    // 5. Links made without asking, against the projects and people each file is really about. Only a model makes them.
    const aboutOf = new Map(data.docs.map((doc) => [doc.path.normalize('NFC'), doc.about]));
    const links = scoreLinks(data, aboutOf, app.db.query("SELECT source_id AS a, target_id AS b FROM record_relationships WHERE status = 'active'")
      .all() as { a: string; b: string }[], pathOf);
    log(`links ${links.right}/${links.made} right, ${links.found}/${links.expected} expected pairs found`);
    const ideas = app.mind.review.report().items.filter((item) => item.kind === 'connect');
    const proposed = scoreLinks(data, aboutOf, ideas.map((idea) => ({ a: idea.left.id, b: idea.right.id })), pathOf);
    const brief: Brief | null = app.mind.understanding.brief();
    return { summary: summarise(data, records.length, cut, answerable.length, links, proposed, { searched, searchHits }, answers, time, embeddings, passes), ...(drafts ? { drafts } : {}), answers, wrongLinks: links.wrong, wrongIdeas: proposed.wrong, brief };
  } finally {
    app.close();
    rmSync(root, { recursive: true, force: true });
  }
}

function holdsAll(question: Question, prompt: string) {
  let text = prompt;
  try { text = (JSON.parse(prompt).messages as { content: unknown }[]).map((message) => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n'); } catch { /* keep the raw body */ }
  return question.accept.every((group) => group.some((value) => holds(text, value)));
}

function scoreLinks(data: DataSet, aboutOf: Map<string, string[]>, rows: { a: string; b: string }[], pathOf: Map<string, string>): Links {
  const about = (path: string | undefined) => path ? aboutOf.get(path) ?? [] : [];
  const names = new Map(data.docs.filter((doc) => doc.path.startsWith('people/')).map((doc) => [doc.path.slice(7, -3).normalize('NFC'), doc.about[0]!]));
  const related = (a: string | undefined, b: string | undefined) => {
    if (!a || !b) return false;
    if (about(a).some((id) => about(b).includes(id))) return true;
    // A person's note belongs with a file that names that person.
    return [[a, b], [b, a]].some(([note, other]) => [...names].some(([name, id]) => about(note).includes(id)
      && data.docs.find((doc) => doc.path.normalize('NFC') === other)?.text.normalize('NFC').includes(name)));
  };
  const wrong: string[] = [];
  const joined = new Set<string>();
  let right = 0;
  for (const row of rows) {
    const [a, b] = [pathOf.get(row.a), pathOf.get(row.b)];
    if (related(a, b)) right += 1;
    else wrong.push(`${a} <> ${b}`);
    joined.add(`${a}|${b}`).add(`${b}|${a}`);
  }
  // Every file about one project should lead to that project's plan.
  const plans = data.docs.filter((doc) => /^projects\/[^/]+$/.test(doc.path));
  const expected = plans.flatMap((plan) => data.docs.filter((doc) => doc !== plan && doc.about.length === 1 && doc.about[0] === plan.about[0])
    .map((doc) => `${doc.path.normalize('NFC')}|${plan.path.normalize('NFC')}`));
  return { made: rows.length, right, wrong, expected: expected.length, found: expected.filter((key) => joined.has(key)).length };
}

function summarise(data: DataSet, imported: number, cut: string[], facts: number, links: Links, ideas: Links, search: { searched: number; searchHits: number },
  answers: Answer[], time: Record<string, number>, embeddings: unknown, passes: { ok: boolean; ms: number; error: string | null }[]) {
  const answerable = answers.filter((item) => item.kind !== 'unanswerable');
  const open = answers.filter((item) => item.kind === 'unanswerable');
  const count = (items: Answer[], outcome: Answer['outcome']) => items.filter((item) => item.outcome === outcome).length;
  const correct = answerable.filter((item) => item.outcome === 'correct');
  const reachable = answerable.filter((item) => !cut.includes(item.id));
  const cited = answerable.reduce((sum, item) => sum + item.cited, 0);
  const by = (key: 'kind' | 'lang') => Object.fromEntries([...new Set(answerable.map((item) => item[key]))].map((value) => {
    const rows = answerable.filter((item) => item[key] === value);
    return [value, `${count(rows, 'correct')}/${rows.length}`];
  }));
  return {
    scorer: SCORER, set: data.set, setVersion: partsOf(data.set).version, files: `${imported}/${data.docs.length}`, factsKeptAtImport: `${facts - cut.length}/${facts}`,
    links: { made: links.made, right: links.right, wrong: links.wrong.length, expectedPairsFound: `${links.found}/${links.expected}` },
    search: `${search.searchHits}/${search.searched}`,
    ask: {
      answerable: answerable.length, correct: correct.length, correctPercent: share(correct.length, answerable.length),
      correctOfReachable: `${count(reachable, 'correct')}/${reachable.length}`, cutAtImport: { questions: cut, correct: correct.filter((item) => cut.includes(item.id)).length },
      wrong: count(answerable, 'wrong'), missed: count(answerable, 'missed'), failed: count(answers, 'failed'),
      factReachedModel: `${answerable.filter((item) => item.sent).length}/${answerable.length}`,
      byKind: by('kind'), byLanguage: by('lang'),
    },
    unanswerable: { asked: open.length, refused: count(open, 'refused'), invented: count(open, 'invented') },
    extras: { wrongLanguage: answers.filter((item) => item.wrongLanguage).length, withRemarks: answers.filter((item) => item.remarks.length).length, withWrongSums: answers.filter((item) => item.wrongSums.length).length },
    citations: { given: cited, supporting: answerable.reduce((sum, item) => sum + item.supported, 0),
      correctAnswersWithSupport: `${correct.filter((item) => item.supported).length}/${correct.length}` },
    ideas: { proposed: ideas.made, right: ideas.right, wrong: ideas.wrong.length },
    understanding: passes, embeddings,
    time: { ...time, promptCharsMedian: middle(answers.map((item) => item.promptChars)), firstWordMsMedian: middle(answers.flatMap((item) => item.firstMs ?? [])), answerMsMedian: middle(answers.map((item) => item.ms)), answerMsMax: Math.max(0, ...answers.map((item) => item.ms)) },
  };
}

if (import.meta.main) {
  const { parseArgs } = await import('node:util');
  const { dataSet } = await import('./generate');
  const { hasHeld, NO_HELD } = await import('./sets');
  const { values } = parseArgs({ options: {
    set: { type: 'string', default: 'work' }, model: { type: 'string' }, provider: { type: 'string', default: 'lmstudio' }, url: { type: 'string' },
    out: { type: 'string' }, limit: { type: 'string' }, models: { type: 'string' }, understand: { type: 'string', default: '3' }, generate: { type: 'string', default: '6' }, setting: { type: 'string', multiple: true, default: [] }, tune: { type: 'string', default: '{}' }, counts: { type: 'boolean', default: false }, languages: { type: 'boolean', default: false },
  } });
  if (!values.model || (values.set !== 'work' && values.set !== 'held')) {
    console.error('Usage: bun test/eval/run.ts --model <id> [--set work|held] [--counts | --languages] [--provider lmstudio|ollama] [--url http://localhost:1234/v1] [--models folder] [--limit n] [--understand n] [--generate n] [--setting key=value] [--tune json] [--out file.json]');
    process.exit(2);
  }
  if (values.set === 'held' && !hasHeld) {
    console.error(NO_HELD);
    process.exit(1);
  }
  const data = dataSet(values.set);
  const result = await evaluate(values.counts ? countSet(data) : values.languages ? languageSet(data) : data, {
    model: values.model, provider: values.provider as 'lmstudio', baseURL: values.url, models: values.models, limit: values.limit ? Number(values.limit) : undefined,
    understand: Number(values.understand), generate: Number(values.generate), modelSettings: mergeModelSettings({}, JSON.parse(values.tune)), settings: Object.fromEntries(values.setting.map((item) => { const at = item.indexOf('='); return [item.slice(0, at), item.slice(at + 1)]; })),
    log: (line) => console.log(line),
  });
  if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result.summary, null, 2));
}

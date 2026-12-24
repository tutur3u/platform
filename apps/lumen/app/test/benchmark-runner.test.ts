import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { appendFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BenchmarkCase } from '../src/benchmark/examples';
import { type Answer, Interrupted, type Question, visibleText } from '../tools/benchmark/ask';
import { dayOf, givesAway, judge, problemOf, PUBLIC_CASES, readPrivateCases, TEST_SET, testSet } from '../tools/benchmark/cases';
import { computerIn, footprintIn, memoryOf } from '../tools/benchmark/computer';
import { firstPart, orderOf, paidBefore, type Plan, progressOf, readRun, runQuestions, startRun, stopRun } from '../tools/benchmark/engine';
import { hold } from '../tools/benchmark/lock';
import { askOpen, localAddress } from '../tools/benchmark/open';
import { readPrivateFile } from '../tools/benchmark/private-files';
import { PROMPT_VERSION } from '../tools/benchmark/prompt';
import { addCorrection, addResult, changedSince, readResults, resultOf, unchangedResults, writeResults } from '../tools/benchmark/publish';
import { readSkill } from '../tools/benchmark/skills';
import { sampleFile, sampleResult } from './benchmark-sample';
import { canaryKey, temporaryHome } from './helpers';

const { home, cleanup } = temporaryHome();
afterAll(cleanup);
let count = 0, folder = '';
beforeEach(() => { folder = join(home, `runs-${count += 1}`); });
const code = async (action: () => unknown) => { try { await action(); } catch (error) { return (error as { code?: string }).code ?? (error as Error).name; } };

/** One invented private question, so that a test counts as complete. */
const hidden: BenchmarkCase = { id: 'en-private-1', language: 'en', kind: 'find', notes: 'The lamp is green.', question: 'What colour is the lamp?', needs: [['green']], never: [] };
const hiddenVi: BenchmarkCase = { id: 'vi-private-1', language: 'vi', kind: 'find', notes: 'Bác Tư giữ chìa khoá của kho gỗ cũ.', question: 'Ai giữ chìa khoá của kho gỗ?', needs: [['Bác Tư']], never: [] };
const secret = [hidden, hiddenVi];
const set = testSet('en', [hidden]);
const plan = (changes: Partial<Plan> = {}): Plan => ({
  id: 'sample-run', started: '2026-12-23T03:00:00Z',
  model: { name: 'Sample Open 8B', id: 'sample/open-8b', version: null, maker: null, open: true, compression: 'Q4_K_M' }, engine: { name: 'LM Studio', version: null },
  settings: { contextTokens: 8_192, maxOutputTokens: 512, reasoning: 'off', temperature: null }, computer: { kind: 'Mac Studio', chip: 'Apple M3 Ultra', memoryGb: 256 },
  lumenVersion: '0.6.0', promptVersion: PROMPT_VERSION, skill: null, language: 'en',
  testSet: { version: TEST_SET.version, hash: set.hash, cases: set.cases.length, privateCount: 1 }, runs: 1, priceDate: null, notes: null, ...changes,
});
const said = (text: string, changes: Partial<Answer> = {}): Answer => ({ text, firstWordSeconds: 0.5, tokensPerSecond: null, ...changes });
/** A model that knows every answer, except where it is told what to say. */
const model = (say: (item: BenchmarkCase, asked: number) => Answer | undefined = () => undefined) => {
  const asked: string[] = [];
  return { asked, ask: async ({ prompt }: Question): Promise<Answer> => {
    const item = set.cases.find(({ notes, question }) => prompt.includes(notes) && prompt.endsWith(question));
    if (!item) return said('A garden in spring.', { tokensPerSecond: 40 });
    asked.push(item.id);
    return say(item, asked.length) ?? said(item.needs.map(([first]) => first).join(', '));
  } };
};
const run = (ask: (question: Question) => Promise<Answer>, whole: boolean, more: Partial<Parameters<typeof runQuestions>[0]> = {}) =>
  runQuestions({ id: 'sample-run', set, skill: null, skillHash: null, ask, whole, folder, ...more });

describe('the questions', () => {
  test('are sound, thirty in each language, and judge their own answer right', () => {
    expect(PUBLIC_CASES.filter((item) => problemOf(item)).map(({ id }) => id)).toEqual([]);
    for (const language of ['en', 'vi'] as const) {
      expect(testSet(language, []).cases).toHaveLength(30);
      expect(new Set(testSet(language, []).cases.map(({ kind }) => kind)).size).toBe(4);
    }
  });

  test('are judged by whole words and numbers, in either way of writing them', () => {
    const wants = (needs: string[][], never: string[] = [], language: 'en' | 'vi' = 'en') => (answer: string) => judge({ language, kind: 'find', needs, never }, answer);
    const total = wants([['46']], ['52']);
    for (const right of ['46', '**46**', '46 dollars', '$46', '46.', '46.00', 'It costs 46, delivery included.']) expect([right, total(right)]).toEqual([right, true]);
    for (const wrong of ['146', '460', '46.5', '4.6', '6', '', '46 or 52', 'NOT FOUND', '46? NOT FOUND']) expect([wrong, total(wrong)]).toEqual([wrong, false]);
    const money = wants([['1.300.000', '1,3 triệu']], [], 'vi');
    for (const right of ['1.300.000 đồng', '1,300,000', '1300000', '1 300 000 đồng', '1,3 triệu đồng', '1.3 Triệu']) expect([right, money(right)]).toEqual([right, true]);
    for (const wrong of ['13.000.000', '1,35 triệu', '300.000']) expect([wrong, money(wrong)]).toEqual([wrong, false]);
    expect(wants([['Lan']])('Plan')).toBe(false);
    expect(wants([['Hạnh']], [], 'vi')('chị Hạnh'.normalize('NFD'))).toBe(true);
    expect(wants([['A'], ['B']])('A')).toBe(false);
    expect(judge({ language: 'vi', kind: 'missing', needs: [['KHÔNG CÓ']], never: ['Sang'] }, 'Không có.')).toBe(true);
    expect(judge({ language: 'vi', kind: 'missing', needs: [['KHÔNG CÓ']], never: ['Sang'] }, 'Không có, có lẽ anh Sang')).toBe(false);
  });

  test('a private file is checked, and nothing in it is repeated', async () => {
    const path = join(home, `private-${count}.json`);
    const write = (value: unknown) => writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 });
    write({ version: TEST_SET.version, cases: [hidden] });
    expect(readPrivateCases(path)).toEqual([hidden]);
    for (const wrong of ['{', { version: 'old', cases: [hidden] }, { version: TEST_SET.version, cases: [{ ...hidden, needs: [] }] }, { version: TEST_SET.version, cases: [{ ...hidden, extra: 1 }] }]) {
      write(wrong);
      const error = await Promise.resolve().then(() => readPrivateCases(path)).then(() => undefined, (caught: Error) => caught);
      expect(error?.message).toBeString();
      expect(error?.message).not.toContain('lamp');
    }
    expect(await code(() => testSet('en', [hidden, hidden]))).toBe('cases');
    expect(await code(() => testSet('en', [{ ...hidden, never: ['green'] }]))).toBe('cases');
    expect(testSet('en', [{ ...hidden, question: 'Which colour?' }]).hash).not.toBe(set.hash);
  });

  // Results are published with these questions. Any change, also of an id, needs a new version: the marks of a result are in the order of the ids.
  test('are the ones the published results were made with', () => {
    expect(TEST_SET.version).toBe('2026-12');
    expect(testSet('en', []).hash).toBe('ce1d98e4d6b638bc737d559eb9fe58b4aa582cdf46b68d780440896a52c02e14');
    expect(testSet('vi', []).hash).toBe('d58216f91b22e5486dabbce9f8c384bbfcbe0f148086c2e57cb16e75036375a0');
  });
});

describe('a test', () => {
  test('asks 5% first, spread over the set, then every question once', () => {
    expect([1, 10, 40, 41, 120].map(firstPart)).toEqual([1, 2, 2, 3, 6]);
    for (const runs of [1, 3, 10]) {
      const order = orderOf(set, runs), first = order.slice(0, firstPart(order.length));
      expect(order).toHaveLength(set.cases.length * runs);
      expect(new Set(order.map(({ key }) => key)).size).toBe(order.length);
      expect(first.every(({ key }) => key.endsWith('#1'))).toBe(true);
      expect(first.at(-1)!.index).toBeGreaterThan(set.cases.length / 2);
    }
  });

  test('pauses after the first part, goes on where it was, and pauses when told to', async () => {
    startRun(plan(), folder);
    const { ask, asked } = model();
    expect(await run(ask, false)).toBe('paused');
    expect(asked).toHaveLength(2);
    expect(await run(ask, false)).toBe('paused');
    expect(asked).toHaveLength(2);
    expect(await run(ask, true, { pause: () => asked.length >= 5 })).toBe('paused');
    expect(asked).toHaveLength(5);
    expect(await run(ask, true)).toBe('done');
    expect(new Set(asked).size).toBe(set.cases.length);
    expect(asked).toHaveLength(set.cases.length);
    expect(progressOf(readRun('sample-run', folder))).toEqual({ done: 31, total: 31, right: 31, wrong: 0, failed: 0 });
    expect(statSync(join(folder, 'runs', 'sample-run.jsonl')).mode & 0o777).toBe(0o600);
    expect(await run(ask, true)).toBe('done');
    expect(asked).toHaveLength(set.cases.length);
  });

  test('asks a question again after a problem that is not the model’s, and after a crash', async () => {
    startRun(plan(), folder);
    let broken = true;
    const { ask, asked } = model((_, nth) => { if (nth === 4 && broken) throw new Interrupted('service', 'busy'); return undefined; });
    expect(await code(() => run(ask, true))).toBe('service');
    expect(progressOf(readRun('sample-run', folder)).done).toBe(3);
    broken = false;
    appendFileSync(join(folder, 'runs', 'sample-run.jsonl'), '{"type":"answer","key":"en-fer');
    expect(await run(ask, true)).toBe('done');
    expect(asked).toHaveLength(set.cases.length + 1);
    expect(progressOf(readRun('sample-run', folder)).right).toBe(31);
  });

  test('never goes on with other questions, instructions or another skill, nor after it was stopped', async () => {
    startRun(plan(), folder);
    const { ask, asked } = model();
    expect(await code(() => run(ask, true, { set: testSet('en', []) }))).toBe('run');
    expect(await code(() => run(ask, true, { skill: { name: 'a', version: '1', text: 'x' }, skillHash: 'x' }))).toBe('run');
    expect(await code(() => startRun(plan(), folder))).toBe('run');
    expect(await code(() => readRun('../x', folder))).toBe('run');
    stopRun('sample-run', folder);
    expect(await code(() => run(ask, true))).toBe('run');
    expect(asked).toHaveLength(0);
    startRun(plan({ id: 'old-prompt', promptVersion: 'p0' }), folder);
    expect(await code(() => run(ask, true, { id: 'old-prompt' }))).toBe('run');
  });

  test('runs in one window only', async () => {
    startRun(plan(), folder);
    const release = hold(join(folder, 'runs'), 'sample-run', 'busy');
    expect(await code(() => run(model().ask, false))).toBe('busy');
    release();
    expect(await run(model().ask, false)).toBe('paused');
  });
});

describe('an open model', () => {
  const question: Question = { system: 'Be brief.', prompt: 'Who?', maxOutputTokens: 100 };
  const sse = (parts: unknown[]) => new Response(`${parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  const words = (...texts: string[]) => sse([...texts.map((content) => ({ id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: { content } }] })),
    { id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 4 } }]);

  test('is asked only on this computer, with nothing from this computer’s environment', async () => {
    for (const address of ['http://127.0.0.1:1234/v1', 'http://localhost:1234/v1/', 'http://[::1]:1/v1']) expect(localAddress(address)).toBeString();
    for (const address of ['http://192.168.1.4:1234/v1', 'http://studio.local:1234/v1', 'https://api.openai.com/v1', 'http://127.0.0.1.evil.com/v1', 'http://a:b@127.0.0.1/v1', 'file:///x', '']) expect(await code(() => localAddress(address))).toBe('address');
    const before = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'from-the-environment';
    try {
      const sent: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
      const answer = await askOpen({ baseURL: 'http://127.0.0.1:1234/v1', model: 'sample/open-8b', temperature: 0, reasoning: 'off',
        send: async (input, init) => { sent.push({ url: String(input), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) }); return words('<thi', 'nk>Maybe Kofi</think>', '\nLena'); } }, question);
      expect(answer).toMatchObject({ text: 'Lena', tokensPerSecond: null });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ url: 'http://127.0.0.1:1234/v1/chat/completions', body: { model: 'sample/open-8b', max_tokens: 100, temperature: 0, reasoning_effort: 'none' } });
      expect([...sent[0]!.headers.values()].join()).not.toContain('from-the-environment');
    } finally {
      if (before === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = before;
    }
  });

  test('a server that refuses or is gone pauses the test; an empty answer is a failed one', async () => {
    const ask = (send: () => Promise<Response>) => askOpen({ baseURL: 'http://127.0.0.1:1234/v1', model: 'm', temperature: null, reasoning: null, send }, question);
    expect(await code(() => ask(async () => Response.json({ error: { message: 'model_not_found' } }, { status: 404 })))).toBe('provider_model_not_found');
    expect(await code(() => ask(async () => { throw new Error('gone'); }))).toBe('server');
    expect(await ask(async () => words('<think>Hmm</think>'))).toMatchObject({ failed: 'empty', firstWordSeconds: null });
  });

  test('hidden reasoning is never taken for an answer', () => {
    expect(['<', '<think', '<think>a', '<think>a</think>', '<think>a</think> b', 'a</think>b', 'b'].map((raw) => visibleText(raw).trim())).toEqual(['', '', '', '', 'b', 'b', 'b']);
  });

  test('its memory is empty rather than wrong', () => {
    const output = 'x\n    phys_footprint: 6 GB\n    phys_footprint_peak: 7168 MB\n', gib = 1024 ** 3;
    expect(footprintIn(output, 'phys_footprint')).toBe(6 * gib);
    expect(memoryOf([1], 5 * gib, () => output)).toEqual({ loadBytes: 6 * gib, peakBytes: 7 * gib });
    // Less than the file it runs from: the server maps the file, which this figure leaves out.
    expect(memoryOf([1], 8 * gib, () => output)).toEqual({ loadBytes: null, peakBytes: null });
    expect(memoryOf([1, 2], 1, (pid) => pid === 1 ? output : 'gone')).toEqual({ loadBytes: null, peakBytes: null });
    expect(memoryOf([1], 1, () => { throw new Error(); })).toEqual({ loadBytes: null, peakBytes: null });
  });

  test('its computer is described without its name', () => {
    expect(computerIn('  Model Name: Mac Studio\n  Chip: Apple M3 Ultra\n  Memory: 256 GB\n  Serial Number (system): ABC\n')).toEqual({ kind: 'Mac Studio', chip: 'Apple M3 Ultra', memoryGb: 256 });
    expect(() => computerIn('Model Name: Toaster')).toThrow();
  });
});

describe('publishing', () => {
  const now = Date.parse('2027-01-20T00:00:00Z');
  const entry = { ...TEST_SET, cases: { en: 31, vi: 31 }, privateCases: { en: 1, vi: 1 } };
  const finished = async (changes: Partial<Plan> = {}, answer?: Parameters<typeof model>[0]) => {
    startRun(plan(changes), folder);
    await run(model(answer).ask, true);
    return readRun('sample-run', folder);
  };

  test('a finished test becomes one checked result, and what was not measured stays empty', async () => {
    const result = resultOf(await finished({}, ({ kind }) => kind === 'count' ? said('99') : kind === 'missing' ? said('', { failed: 'empty', firstWordSeconds: null }) : undefined), set);
    expect(result).toMatchObject({ cases: 31, right: 21, wrong: 5, failed: 5, firstWordSeconds: 0.5, tokensPerSecond: 40, memory: { loadBytes: null, peakBytes: null }, cost: null });
    const file = addResult(sampleFile(), { ...result, date: '2026-12-23' }, entry, [], secret, now);
    expect(file.results).toHaveLength(2);
    expect(await code(() => addResult(file, { ...result, date: '2026-12-23' }, entry, [], secret, now))).toBe('InvalidBenchmark');
    expect(await code(() => addResult(file, { ...result, id: 'b', date: '2026-12-23' }, { ...entry, cases: { en: 31, vi: 30 } }, [], secret, now))).toBe('publish');
    expect(await code(() => addResult(sampleFile(), { ...result, date: '2026-12-23', notes: 'Ran on otter' }, entry, ['otter'], secret, now))).toBe('InvalidBenchmark');
  });

  test('a paid result holds a cost only when every answer was counted', async () => {
    const paid = { priceDate: '2026-12-21', model: { name: 'GPT-6 Luna', id: 'gpt-6-luna', version: null, maker: 'OpenAI', open: false, compression: null }, computer: null };
    const cost = (item: BenchmarkCase) => said(item.needs.map(([first]) => first).join(', '), { cost: 1_000_000 });
    expect(resultOf(await finished(paid, cost), set).cost).toEqual({ usd: 0.031, priceDate: '2026-12-21' });
    folder += '-b';
    expect(resultOf(await finished(paid, (item, nth) => nth === 7 ? said('x') : cost(item)), set).cost).toBeNull();
  });

  test('an unfinished, stopped or public-only test is refused', async () => {
    startRun(plan(), folder);
    await run(model().ask, false);
    expect(await code(() => resultOf(readRun('sample-run', folder), set))).toBe('publish');
    folder += '-b';
    expect(await code(async () => resultOf(await finished({ testSet: { ...plan().testSet, privateCount: 0 } }), set))).toBe('publish');
    folder += '-c';
    const state = await finished();
    stopRun('sample-run', folder);
    expect(resultOf(state, set).right).toBe(31);
    expect(await code(() => resultOf(readRun('sample-run', folder), set))).toBe('publish');
  });

  test('a correction is added beside the result, which stays as it was', async () => {
    const path = join(home, `results-${count}.json`), before: ReturnType<typeof sampleFile> = { ...sampleFile(), testSets: [{ ...sampleFile().testSets[0]!, privateCases: { en: 1, vi: 1 } }] };
    const correction = { result: sampleResult().id, date: '2026-12-22', text: 'The answer key had a mistake.', withdrawn: false };
    writeResults(path, addCorrection(before, correction, [], secret, now));
    expect(readResults(path)).toEqual({ ...before, corrections: [correction] });
    expect(readdirSync(home).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    expect(await code(() => addCorrection(before, { ...correction, text: 'See /Users/someone' }, [], secret, now))).toBe('InvalidBenchmark');
  });
});

describe('what is published', () => {
  const now = Date.parse('2027-01-20T00:00:00Z');
  const path = () => join(folder, 'runs', 'sample-run.jsonl');
  const finish = async (answer?: Parameters<typeof model>[0]) => { startRun(plan(), folder); await run(model(answer).ask, true); };

  test('was judged by the rule: a verdict or an answer changed by hand is refused', async () => {
    await finish(() => said('hello'));
    const written = readFileSync(path(), 'utf8');
    expect(resultOf(readRun('sample-run', folder), set)).toMatchObject({ right: 0, wrong: 31 });
    for (const changed of [written.replaceAll('"verdict":"wrong"', '"verdict":"right"'), written.replace('"verdict":"wrong"', '"verdict":"failed"'), written.replace(/"key":"[^"#]+#1"/, '"key":"en-other#1"')]) {
      expect(changed).not.toBe(written);
      writeFileSync(path(), changed);
      expect(await code(() => resultOf(readRun('sample-run', folder), set))).toBe('publish');
    }
    writeFileSync(path(), written);
    expect(await code(() => resultOf(readRun('sample-run', folder), testSet('en', [{ ...hidden, question: 'Which?' }])))).toBe('publish');
  });

  test('names the file of its answers, which nothing adds to later', async () => {
    await finish();
    const { record } = resultOf(readRun('sample-run', folder), set);
    expect(await run(model().ask, true)).toBe('done');
    expect(readRun('sample-run', folder).digest).toBe(record);
    writeFileSync(path(), readFileSync(path(), 'utf8').replace('"firstWordSeconds":0.5', '"firstWordSeconds":0.1'));
    expect(readRun('sample-run', folder).digest).not.toBe(record);
  });

  test('is refused when anything committed was changed or removed, on this branch or the main one', async () => {
    const root = join(home, `repository-${count}`), file = join(root, 'src/benchmark/results.json');
    mkdirSync(join(root, 'src/benchmark'), { recursive: true });
    const git = (...args: string[]) => {
      const { exitCode } = Bun.spawnSync(['git', '-C', root, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args]);
      expect(exitCode).toBe(0);
    };
    const first = sampleFile(), more = sampleFile([sampleResult(), sampleResult({ id: 'second' })]);
    writeResults(file, first);
    expect(await code(() => unchangedResults(root))).toBe('git');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    expect(unchangedResults(root)).toEqual(first);
    writeResults(file, more);
    expect(unchangedResults(root)).toEqual(more);
    const better = sampleFile([sampleResult({ right: 39, wrong: 0 })]);
    for (const wrong of [better, sampleFile([])]) {
      writeResults(file, wrong);
      expect(await code(() => unchangedResults(root))).toBe('publish');
    }
    const commit = (next: typeof first, message: string) => {
      writeResults(file, next);
      git('commit', '-q', '-a', '-m', message);
    };
    // Committing a change does not make it true, neither on another branch nor on the main one.
    git('switch', '-q', '-c', 'other');
    commit(better, 'change');
    expect(await code(() => unchangedResults(root))).toBe('publish');
    git('branch', '-q', '-f', 'main', 'other');
    expect(await code(() => unchangedResults(root))).toBe('publish');
    // Nor do later commits or removing it first. Undoing it does help.
    commit(sampleFile([]), 'remove');
    expect(await code(() => unchangedResults(root))).toBe('publish');
    commit(sampleFile([sampleResult({ right: 39, wrong: 0 }), sampleResult({ id: 'second' })]), 'again');
    expect(await code(() => unchangedResults(root))).toBe('publish');
    commit(more, 'undo');
    expect(unchangedResults(root)).toEqual(more);
    // A branch from before the first result knows nothing of it, but the main one does.
    git('branch', '-q', '-f', 'main', 'other');
    git('switch', '-q', '--orphan', 'older');
    mkdirSync(join(root, 'src/benchmark'), { recursive: true });
    writeResults(file, better);
    git('add', '.');
    git('commit', '-q', '-m', 'copied');
    expect(await code(() => unchangedResults(root))).toBe('publish');
    // Where a part of the history is missing, nobody can tell.
    const part = `${root}-part`;
    git('clone', '-q', '--branch', 'main', '--depth', '1', `file://${root}`, part);
    expect(await code(() => unchangedResults(part))).toBe('git');
  }, 180_000);

  test('still says what its saved answers say, or shows what was changed', async () => {
    await finish();
    const state = readRun('sample-run', folder), result = JSON.parse(JSON.stringify(resultOf(state, set))) as ReturnType<typeof resultOf>;
    expect(changedSince(result, state)).toEqual([]);
    expect([...result.marks!].reduce((sum, times) => sum + Number(times), 0)).toBe(result.right);
    // The first results were published without them.
    expect(changedSince({ ...result, marks: undefined }, state)).toEqual([]);
    expect(changedSince({ ...result, marks: [...result.marks!].reverse().join('').replace('1', '0') }, state)).toEqual(['marks']);
    expect(changedSince({ ...result, right: result.right - 1, wrong: result.wrong + 1 }, state)).toEqual(['right', 'wrong']);
    expect(changedSince({ ...result, cost: { usd: 1, priceDate: '2026-12-23' }, model: { ...result.model, name: 'Another' } }, state).sort()).toEqual(['cost', 'model']);
    expect(changedSince({ ...result, record: `sha256:${'0'.repeat(64)}` }, state)).toEqual(['record']);
  });

  // The copies tests run in have no history, so this one says something only where the repository itself is. Run it there before each release.
  test.skipIf(!existsSync(resolve(import.meta.dir, '../.git')))('keeps every result ever committed as it was', () => {
    expect(unchangedResults().format).toBe(1);
  });

  test('gives away no private question, in a note or a correction', async () => {
    for (const text of ['What colour is the lamp?', 'We asked what COLOUR is  the lamp - twice', 'the lamp is green', 'One answer was green.', 'Đáp án là bác Tư', 'giữ chìa khoá của kho']) expect([text, givesAway(text, secret)]).toEqual([text, true]);
    for (const text of ['One question was unclear.', 'The lamp question had two answers.', 'NOT FOUND was judged wrong once.']) expect([text, givesAway(text, [...secret, { ...hidden, kind: 'missing', needs: [['NOT FOUND']] }])]).toEqual([text, false]);
    await finish();
    const result = { ...resultOf(readRun('sample-run', folder), set), date: '2026-12-23' }, entry = { ...TEST_SET, cases: { en: 31, vi: 31 }, privateCases: { en: 1, vi: 1 } };
    expect(await code(() => addResult(sampleFile(), { ...result, notes: 'One answer was green.' }, entry, [], secret, now))).toBe('private');
    expect(await code(() => addResult(sampleFile(), result, entry, [], [], now))).toBe('cases');
    const file = addResult(sampleFile(), result, entry, [], secret, now), correction = { result: result.id, date: '2026-12-24', text: 'One question was unclear.', withdrawn: false };
    expect(addCorrection(file, correction, [], secret, now).corrections).toHaveLength(1);
    const problem = await Promise.resolve().then(() => addCorrection(file, { ...correction, text: `Unclear: ${hidden.question}` }, [], secret, now)).then(() => undefined, (error: Error & { code?: string }) => error);
    expect(problem?.code).toBe('private');
    expect(problem?.message).not.toContain('lamp');
    for (const some of [[], [hidden]]) expect(await code(() => addCorrection(file, correction, [], some, now))).toBe('cases');
  });

  test('has days in Vietnam, and the day its prices were read stays with the test', async () => {
    expect(dayOf('2026-12-22T17:00:00Z')).toBe('2026-12-23');
    expect(dayOf('2026-12-22T16:59:59Z')).toBe('2026-12-22');
    await finish();
    writeFileSync(path(), readFileSync(path(), 'utf8').replaceAll(/"at":"[^"]+"/g, '"at":"2026-12-22T23:30:00Z"'));
    // Half past six in the morning of the day the test set was made.
    expect(resultOf(readRun('sample-run', folder), set).date).toBe(TEST_SET.date);
  });

  test('a new ledger is told what paid tests before it cost', async () => {
    expect(paidBefore(folder)).toBeUndefined();
    await finish();
    expect(paidBefore(folder)).toBeUndefined();
    startRun(plan({ id: 'paid-run', model: { ...plan().model, open: false }, computer: null }), folder);
    expect(paidBefore(folder)).toBe(0);
    await run((question) => model().ask(question).then((answer) => ({ ...answer, cost: 5 })), false, { id: 'paid-run' });
    expect(paidBefore(folder)).toBe(10);
  });
});

test('a skill comes only from its own folder, by its name, and holds nothing private', async () => {
  const skills = join(realpathSync(home), 'skills'), diary = join(home, 'diary.md');
  mkdirSync(skills);
  const write = (name: string, text: string) => writeFileSync(join(skills, `${name}.md`), text);
  write('careful-reader', '# Careful reader\n\nRead the notes twice.\n');
  write('key', `Use ${canaryKey()} here`);
  write('path', 'First line\nSee /Users/someone/notes');
  write('name', 'Made on otter');
  write('empty', ' \n');
  writeFileSync(diary, 'Dear diary');
  symlinkSync(diary, join(skills, 'link.md'));
  linkSync(diary, join(skills, 'second.md'));
  symlinkSync(skills, join(home, 'elsewhere'));
  expect(readSkill('careful-reader', '1', [], skills)).toMatchObject({ skill: { name: 'careful-reader', version: '1', text: expect.stringContaining('twice') } });
  for (const name of ['../diary', diary, 'careful-reader.md', 'Careful-reader', '', 'none', 'key', 'path', 'name', 'empty', 'link', 'second']) expect([name, await code(() => readSkill(name, '1', ['otter'], skills))]).toEqual([name, 'skill']);
  expect(await code(() => readSkill('careful-reader', '1', [], join(home, 'elsewhere')))).toBe('skill');
});

test('nothing private is read from inside this repository', () => {
  for (const name of ['../package.json', '../tools/benchmark/cli.ts']) {
    const path = join(home, `inside-${count}`), file = resolve(import.meta.dir, name);
    symlinkSync(resolve(file, '..'), path);
    const refused = () => readPrivateFile(join(path, name.split('/').at(-1)!), 1_000_000, 'key file');
    // Also when reached through a linked folder.
    expect(refused).toThrow(/inside a repository/);
    unlinkSync(path);
  }
});

test('nor from inside another repository or another working copy', () => {
  // A working copy has a file where a repository has a folder.
  for (const make of [(path: string) => { mkdirSync(path); }, (path: string) => { writeFileSync(path, 'gitdir: /elsewhere'); }]) {
    const copy = join(home, `copy-${count += 1}`), file = join(copy, 'keys/key');
    mkdirSync(join(copy, 'keys'), { recursive: true });
    writeFileSync(file, 'sample', { mode: 0o600 });
    expect(readPrivateFile(file, 100, 'key file')).toBe('sample');
    make(join(copy, '.git'));
    expect(() => readPrivateFile(file, 100, 'key file')).toThrow(/inside a repository/);
  }
});

test('nothing in the app uses the runner', () => {
  const root = resolve(import.meta.dir, '../src');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(?:ts|tsx|json)$/.test(name));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((name) => /tools\/benchmark/.test(readFileSync(join(root, name), 'utf8')))).toEqual([]);
});

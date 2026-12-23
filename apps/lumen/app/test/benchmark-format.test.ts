import { describe, expect, test } from 'bun:test';
import { checkBenchmark, checkHistory, InvalidBenchmark, privateText } from '../src/benchmark/check';
import type { BenchmarkFile, BenchmarkResult } from '../src/benchmark/format';
import { compareResults, measuredModel, newestTestSet, scoreRange } from '../src/benchmark/published';
import shipped from '../src/benchmark/results.json';
import { canaryKey } from './helpers';
import { closedResult, sampleFile, sampleResult } from './benchmark-sample';

const now = Date.parse('2026-12-22T12:00:00Z');
const problems = (input: unknown, names?: string[]) => {
  try { checkBenchmark(input, { now, names }); return []; }
  catch (error) { if (!(error instanceof InvalidBenchmark)) throw error; return error.problems; }
};
const refused = (changes: Partial<BenchmarkResult>) => problems(sampleFile([sampleResult(changes)])).map((item) => item.at);

test('the file shipped with Lumen is valid and holds nothing invented', () => {
  const file = checkBenchmark(shipped);
  expect(file.results.filter((item) => /sample|invented/i.test(JSON.stringify(item)))).toEqual([]);
});

describe('the checker', () => {
  test('accepts an open and a closed result, with unknown values left empty', () => {
    const file = sampleFile([sampleResult({ firstWordSeconds: null, tokensPerSecond: null, memory: { loadBytes: null, peakBytes: null }, lumenVersion: null }), closedResult()]);
    expect(checkBenchmark(file, { now })).toEqual(file);
  });

  test('accepts the names real models and engines have', () => {
    for (const id of ['qwen/qwen4-35b-a3b', 'google/gemma-4-e4b-qat', 'qwen3.5:9b', 'hf.co/bartowski/Meta-Llama-3.1-8B-Instruct-GGUF', 'gpt-6-luna', 'some-model@q4_k_m']) {
      expect(privateText(id)).toBeUndefined();
    }
    expect(refused({ model: { ...sampleResult().model, version: `sha256:${'0a'.repeat(32)}` } })).toEqual([]);
    expect(refused({ notes: 'Đo hai lần, right/wrong checked by hand; 12.5 tokens / second.' })).toEqual([]);
  });

  test.each([
    ['a path', '/Users/someone/models/x.gguf'], ['a path in a sentence', 'Loaded from ~/models/x'], ['a Windows path', 'C:\\models\\x'],
    ['a path without a start', 'see Users/../home/someone/x'], ['a web address', 'http://studio:1234/v1'], ['an email', 'ask someone@example.com'],
    ['an address', 'ran on 192.168.1.20'], ['a computer name', 'someones-mac-studio.local'], ['another computer name', 'Someone’s MacBook Pro'],
    ['a third computer name', 'Someones-MacBook-Pro'], ['a key', canaryKey()], ['a bearer', 'Bearer abcdefghijklmnop'],
    ['a key of another service', `gh${'p_'}abcdefghijklmnop1234`], ['a long random text', 'aB3'.repeat(12)], ['a hidden character', 'fine\u202etext'],
    ['a full-width email', 'someone＠example．com'],
  ])('refuses %s wherever it stands, and never repeats it', (_name, text) => {
    for (const place of [{ notes: text }, { engine: { name: text, version: null } }, { model: { ...sampleResult().model, name: text } }, { skill: { name: text, version: '1' } }] as Partial<BenchmarkResult>[]) {
      expect(refused(place).length).toBeGreaterThan(0);
    }
    const found = problems(sampleFile([sampleResult()], [{ result: 'sample-open-en', date: '2026-12-21', text, withdrawn: false }]));
    expect(found.length).toBeGreaterThan(0);
    expect(JSON.stringify(found)).not.toContain(JSON.stringify(text).slice(1, -1));
  });

  test('refuses the names given to it, such as this computer and its account', () => {
    const file = sampleFile([sampleResult({ notes: 'Measured by Harbour-Seven.' })]);
    expect(problems(file)).toEqual([]);
    expect(problems(file, ['harbour-seven'])).toEqual([{ at: 'results.0.notes', problem: 'holds a name from this computer' }]);
  });

  test('refuses fields it does not know, without repeating their names', () => {
    const extra = { ...sampleFile(), hostname: 'x' };
    expect(problems(extra)).toEqual([{ at: '', problem: 'has a field the format does not know' }]);
    expect(problems(sampleFile([{ ...sampleResult(), apiKey: 'x' } as BenchmarkResult])).map((item) => item.at)).toEqual(['results.0']);
    expect(problems({ ...sampleFile(), format: 2 }).map((item) => item.at)).toEqual(['format']);
    for (const input of [null, [], 'x', {}]) expect(problems(input).length).toBeGreaterThan(0);
  });

  test('refuses figures that disagree', () => {
    expect(refused({ right: 35 })).toEqual(['results.0']);
    expect(refused({ record: 'sha256:short' })).toEqual(['results.0.record']);
    expect(refused({ cases: 2, right: 2, wrong: 0, failed: 0 })).toEqual(['results.0.cases']);
    expect(refused({ testSet: 'other' })).toEqual(['results.0.testSet']);
    expect(refused({ date: '2026-12-25' })).toEqual(['results.0.date']);
    expect(refused({ date: '2026-02-30' })).toContain('results.0.date');
    expect(refused({ date: '2026-12-01' })).toEqual(['results.0.date']);
    expect(refused({ computer: null })).toEqual(['results.0.computer']);
    expect(refused({ cost: { usd: 1, priceDate: '2026-12-01' } })).toEqual(['results.0.cost']);
    expect(refused({ memory: { loadBytes: 9, peakBytes: 8 } })).toEqual(['results.0.memory']);
    expect(refused({ right: 0, wrong: 0, failed: 40 })).toEqual(['results.0']);
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) expect(refused({ tokensPerSecond: bad })).toEqual(['results.0.tokensPerSecond']);
    expect(problems(sampleFile([closedResult({ cost: null })]))).toEqual([]);
    expect(problems(sampleFile([closedResult({ cost: { usd: 1, priceDate: '2026-12-21' } })])).map((item) => item.at)).toEqual(['results.0.cost.priceDate']);
    expect(problems(sampleFile([sampleResult(), sampleResult()])).map((item) => item.at)).toEqual(['results.1.id']);
    expect(problems(sampleFile(undefined, [{ result: 'nothing', date: '2026-12-21', text: 'Wrong.', withdrawn: true }])).map((item) => item.at)).toEqual(['corrections.0.result']);
  });

  test('old runs can be added to and corrected, never changed or removed', () => {
    const before = sampleFile(), run = before.results[0]!;
    const correction = { result: run.id, date: '2026-12-21', text: 'The speed was measured while another program ran.', withdrawn: false };
    const next: BenchmarkFile = { ...before, results: [run, sampleResult({ id: 'later' })], corrections: [correction] };
    expect(checkHistory(before, next)).toEqual([]);
    expect(checkHistory(before, { ...before, results: [{ ...run, right: 35, wrong: 4 }] })).toHaveLength(1);
    expect(checkHistory(before, { ...before, results: [] })).toHaveLength(1);
    expect(checkHistory(next, { ...next, corrections: [{ ...correction, text: 'Nothing.' }] })).toHaveLength(1);
    expect(checkHistory(before, { ...before, testSets: [] })).toHaveLength(1);
  });
});

describe('comparing', () => {
  const options = { testSet: 'sample-1', language: 'en' } as const;
  const scored = (id: string, right: number, changes: Partial<BenchmarkResult> = {}) => sampleResult({
    id, right, wrong: 40 - right, failed: 0, model: { ...sampleResult().model, id: `sample/${id}`, name: id }, ...changes,
  });
  const names = (file: BenchmarkFile) => compareResults(file, options).map((group) => group.entries.map((item) => item.result.id));

  test('the range holds the score and narrows with more cases, not with more runs', () => {
    const range = scoreRange({ right: 34, cases: 40, runs: 1 });
    expect(range.share).toBe(0.85);
    expect(range.low).toBeCloseTo(0.709, 2);
    expect(range.high).toBeCloseTo(0.929, 2);
    expect(scoreRange({ right: 68, cases: 40, runs: 2 })).toEqual(range);
    expect(scoreRange({ right: 40, cases: 40, runs: 1 }).high).toBe(1);
    expect(scoreRange({ right: 0, cases: 40, runs: 1 }).low).toBe(0);
    expect(scoreRange({ right: 340, cases: 400, runs: 1 }).low).toBeGreaterThan(range.low);
  });

  test('scores inside the range are a tie, highest first; a clear difference is not', () => {
    const file = sampleFile([scored('b', 34), scored('a', 33), scored('c', 12)]);
    expect(names(file)).toEqual([['b', 'a'], ['c']]);
    expect(compareResults(file, options).map((group) => group.tied)).toEqual([true, false]);
  });

  test('the newest run stands for a setup, older ones stay, and a withdrawn one is not used', () => {
    const old = sampleResult({ id: 'old' }), late = sampleResult({ id: 'late', date: '2026-12-21', right: 30, wrong: 9 });
    const file = sampleFile([late, old]);
    expect(compareResults(file, options)[0]!.entries[0]).toMatchObject({ result: { id: 'late' }, earlier: [{ id: 'old' }] });
    file.corrections.push({ result: 'late', date: '2026-12-22', text: 'The wrong model was loaded.', withdrawn: true });
    expect(compareResults(file, options)[0]!.entries[0]).toMatchObject({ result: { id: 'old' }, earlier: [{ id: 'late' }] });
  });

  test('languages, skills and test sets are never mixed', () => {
    const file = sampleFile([sampleResult(), sampleResult({ id: 'vi', language: 'vi' }), sampleResult({ id: 'skilled', skill: { name: 'Sample skill', version: '1' } })]);
    expect(names(file)).toEqual([['sample-open-en', 'skilled']]);
    expect(compareResults(file, { ...options, skill: true })[0]!.entries.map((item) => item.result.id)).toEqual(['skilled']);
    expect(compareResults(file, { ...options, testSet: 'sample-2' })).toEqual([]);
    expect(newestTestSet(file)?.version).toBe('sample-1');
    expect(newestTestSet(sampleFile([]))).toBeUndefined();
  });

  test('suggestions read the same figures, from one run with both languages', () => {
    const en = sampleResult(), vi = sampleResult({ id: 'vi', language: 'vi', right: 30, wrong: 10, failed: 0, firstWordSeconds: 1.9 });
    const file = sampleFile([en, vi]);
    expect(measuredModel(['SAMPLE/open-8b', 'open:8b'], file)).toEqual({
      date: '2026-12-20', on: 'Mac Studio', computer: en.computer!, answers: [64, 80], vietnamese: [30, 40], firstWordSeconds: 1.9,
      memory: { context: 8_192, loadBytes: 5_000_000_000, peakBytes: 6_000_000_000 },
    });
    expect(measuredModel(['sample/open-8b'], sampleFile([en]))).toBeUndefined();
    expect(measuredModel(['sample/open-8b'], sampleFile([en, { ...vi, date: '2026-12-21' }]))).toBeUndefined();
    expect(measuredModel(['sample-closed-1'], sampleFile([closedResult(), closedResult({ id: 'c-vi', language: 'vi' })]))).toBeUndefined();
    file.corrections.push({ result: 'vi', date: '2026-12-21', text: 'Wrong settings.', withdrawn: true });
    expect(measuredModel(['sample/open-8b'], file)).toBeUndefined();
  });
});

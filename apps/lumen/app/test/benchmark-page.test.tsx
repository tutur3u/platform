import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { renderToStaticMarkup } from 'react-dom/server';
import { EXAMPLES } from '../src/benchmark/examples';
import type { BenchmarkFile, BenchmarkResult } from '../src/benchmark/format';
import { compareResults, fitsComputer, newestTestSet, PUBLISHED, withdrawn } from '../src/benchmark/published';
import { RIGHT_RESULT_WRONG_FORM, wrongKinds } from '../src/benchmark/reading';
import { I18nProvider } from '../src/ui/i18n';
import { Results } from '../src/ui/routes/benchmark';
import { closedResult, sampleFile, sampleResult } from './benchmark-sample';

const GIB = 1024 ** 3;
const large = { memoryBytes: 64 * GIB, usableBytes: 47 * GIB }, small = { memoryBytes: 8 * GIB, usableBytes: 4 * GIB };
const original = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
const speak = (value: string) => Object.defineProperty(navigator, 'language', { value, configurable: true });
beforeAll(() => {
  speak('en');
  globalThis.document = { documentElement: {} } as Document;
});
afterAll(() => {
  globalThis.document = original.document;
  if (original.language) Object.defineProperty(navigator, 'language', original.language); else Reflect.deleteProperty(navigator, 'language');
});

const html = (file: BenchmarkFile, machine?: typeof large) =>
  renderToStaticMarkup(<I18nProvider><TooltipProvider><Results file={file} machine={machine} onSetUp={() => {}} /></TooltipProvider></I18nProvider>);
const words = (file: BenchmarkFile, machine?: typeof large) => html(file, machine).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the Benchmark page', () => {
  test('says there are no final results yet, and still shows who tests, how, and examples', () => {
    const text = words(sampleFile([]));
    for (const part of ['No final results yet', 'Tuturuuu made these tests', 'How we test', 'Checked by a fixed rule', 'Who orders the shelves?']) expect(text).toContain(part);
    expect(text).not.toContain('Ai đặt kệ sách?');
    expect(html(sampleFile([]))).not.toContain('<table');
    if (!PUBLISHED.results.length) expect(words(PUBLISHED)).toContain('No final results yet');
  });

  test('shows score, range, speed, memory, cost, date and the computer of each result', () => {
    const text = words(sampleFile([sampleResult(), closedResult({ right: 35, wrong: 5, failed: 0 })]), large);
    for (const part of ['Sample Open 8B', 'Sample Closed', '85%', '71–93', '1.4s', '63 tokens/s', '6 GB', 'No charge', '$1.05', 'Mac Studio, Apple M3 Ultra, 256 GB', 'Sample Inc&#x27;s servers', 'a laptop is usually slower']) {
      expect(text).toContain(part);
    }
    expect(html(sampleFile())).toContain('34 of 40 right, 85%. The true score is probably between 71% and 93%.');
  });

  test('calls differences inside the range a tie, and clear ones not', () => {
    const other = (right: number) => closedResult({ right, wrong: 40 - right, failed: 0 });
    expect(words(sampleFile([sampleResult(), other(36)]))).toContain('Best, tied');
    const clear = words(sampleFile([sampleResult(), other(10)]));
    expect(clear).not.toMatch(/Best, tied|tied with each other/);
    expect(clear).toContain('Clearly below the best');
  });

  test('says what was not measured, and never shows it as nothing', () => {
    const unknown: Partial<BenchmarkResult> = { firstWordSeconds: null, tokensPerSecond: null, memory: { loadBytes: null, peakBytes: null } };
    const text = words(sampleFile([sampleResult(unknown)]), large);
    expect(text.split('Not measured')).toHaveLength(7);
    expect(text).not.toMatch(/Fits|Too big|Tight/);
    const closed = words(sampleFile([closedResult({ cost: null })]));
    expect(closed).toContain('Not measured');
    expect(closed).not.toContain('No charge');
  });

  test('offers to set up only what this computer can hold', () => {
    expect(fitsComputer(sampleResult(), large)).toBe('fits');
    expect(fitsComputer(sampleResult(), { memoryBytes: 9 * GIB, usableBytes: 6 * GIB })).toBe('tight');
    expect(fitsComputer(sampleResult(), small)).toBe('tooBig');
    expect(fitsComputer(sampleResult(), undefined)).toBeUndefined();
    expect(fitsComputer(closedResult(), large)).toBeUndefined();
    expect(html(sampleFile(), large)).toContain('Set up Sample Open 8B');
    expect(words(sampleFile(), small)).toContain('Too big for this computer');
    expect(html(sampleFile(), small)).not.toContain('Set up Sample Open 8B');
    expect(html(sampleFile([closedResult()]), large)).not.toContain('Set up Sample');
  });

  test('works in Vietnamese and uses no inline styles', () => {
    speak('vi');
    try {
      expect(words(sampleFile([sampleResult({ language: 'vi' })]), large)).toContain('Vừa với máy này');
      expect(words(sampleFile([]))).toContain('Ai đặt kệ sách?');
    } finally { speak('en'); }
    expect(html(sampleFile(), large)).not.toContain('style=');
  });
});

const inBoth = (file: BenchmarkFile) => (['en', 'vi'] as const).map((language) => {
  speak(language);
  try { return { language, html: html(file), words: words(file) }; } finally { speak('en'); }
});

test('stands beside how to read the scores and who tested, in both languages', () => {
  const runs = (['en', 'vi'] as const).flatMap((language) => [
    closedResult({ id: `off-${language}`, language, right: 34, wrong: 6, failed: 0 }),
    closedResult({ id: `low-${language}`, language, right: 39, wrong: 1, failed: 0, model: { ...closedResult().model, name: 'Sample Thinker', id: 'sample-thinker' }, settings: { ...closedResult().settings, reasoning: 'low' } }),
  ]);
  const [en, vi] = inBoth(sampleFile(runs));
  for (const part of ['Tested by us. Not connected with or approved by the makers of these models.', '40 questions in each language, each asked once.', 'A difference of one or two questions means little.',
    '10 of the 40 questions stay private, so others cannot repeat the test exactly.', 'some cannot switch it off', 'with other questions and other scoring', 'Best, tied: their ranges overlap',
    'A model whose range overlaps the range of the best score is tied with it.', 'For Sample Thinker, the time to the first word includes reasoning.', 'Prices on 18 Dec 2026']) expect(en!.words).toContain(part);
  for (const part of ['không được họ phê duyệt', 'Mỗi ngôn ngữ có 40 câu hỏi, mỗi câu hỏi một lần.', '10 trong 40 câu hỏi được giữ kín', 'các khoảng điểm chồng lên nhau',
    'Với Sample Thinker, thời gian đến từ đầu tiên gồm cả thời gian suy luận.', 'Giá ngày 18 thg 12, 2026']) expect(vi!.words).toContain(part);
  expect(words(sampleFile([closedResult()]))).not.toContain('includes reasoning');
});

// These hold for whatever is published, also after a model was withdrawn: a name must come off the page without a change here.
describe('the published results', () => {
  const live = (file: BenchmarkFile, language: 'en' | 'vi') =>
    compareResults(file, { testSet: newestTestSet(file)?.version ?? '', language, skill: false }).flatMap(({ entries }) => entries.map(({ result }) => result));
  /** Names, exact names and makers that no run on the page has any more. */
  const gone = (file: BenchmarkFile, language: 'en' | 'vi') => {
    const names = (item: BenchmarkResult) => [item.model.name, item.model.id, item.model.maker].filter((name) => name !== null);
    const shown = new Set(live(file, language).flatMap(names));
    return file.results.flatMap(names).filter((name) => !shown.has(name));
  };
  const check = (file: BenchmarkFile) => {
    for (const { language, words: text, html: page } of inBoth(file)) {
      for (const { model } of live(file, language)) for (const name of [model.name, model.id]) expect(text).toContain(name);
      for (const name of gone(file, language)) expect(page).not.toContain(name);
      // Names stand in plain text: in no heading, and with no picture.
      const headings = [...page.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gs)].map(([, inside]) => inside).join(' ');
      for (const { model } of file.results) for (const name of [model.name, model.id, model.maker]) if (name) expect(headings).not.toContain(name);
      expect(page).not.toMatch(/<img|<picture|style=/);
    }
  };

  test('show their exact names in plain text, and nothing of a withdrawn model', () => check(PUBLISHED));

  test('lose every mention of a model once all its runs are withdrawn', () => {
    for (const name of new Set(PUBLISHED.results.map(({ model }) => model.name))) {
      const runs = PUBLISHED.results.filter(({ model }) => model.name === name);
      const file = { ...PUBLISHED, corrections: [...PUBLISHED.corrections, ...runs.map((item) => ({ result: item.id, date: item.date, text: 'Withdrawn.', withdrawn: true }))] };
      for (const language of ['en', 'vi'] as const) expect(gone(file, language)).toContain(name);
      check(file);
    }
  });

  test('have every wrong answer sorted, which changes no score', () => {
    for (const item of PUBLISHED.results.filter(({ id }) => !withdrawn(PUBLISHED, id))) {
      expect(RIGHT_RESULT_WRONG_FORM[item.id]).toBeLessThanOrEqual(item.wrong);
      const kinds = wrongKinds(item);
      if (kinds) expect(kinds.result + kinds.form).toBe(item.wrong);
    }
    const known = new Set(PUBLISHED.results.map(({ id }) => id));
    expect(Object.keys(RIGHT_RESULT_WRONG_FORM).filter((id) => !known.has(id))).toEqual([]);
    expect(wrongKinds({ id: 'x', wrong: 6 }, { x: 1 })).toEqual({ result: 5, form: 1 });
    expect(wrongKinds({ id: 'x', wrong: 0 }, { x: 0 })).toBeUndefined();
    expect(wrongKinds({ id: 'toString', wrong: 6 })).toBeUndefined();
  });
});

test('each example can be checked from its own notes', () => {
  expect(new Set(EXAMPLES.map((item) => item.id)).size).toBe(EXAMPLES.length);
  for (const { kind, notes, needs, never } of EXAMPLES) {
    expect(needs.length).toBeGreaterThan(0);
    if (kind === 'find') expect(notes).toContain(needs[0]![0]!);
    for (const wrong of never) expect(needs.flat().some((text) => text.includes(wrong))).toBe(false);
  }
});

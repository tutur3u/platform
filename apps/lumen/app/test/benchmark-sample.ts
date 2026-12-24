import { type BenchmarkFile, type BenchmarkResult, FORMAT } from '../src/benchmark/format';

/** Invented figures for tests. They describe no real model and are never shown in the app. */
export function sampleResult(changes: Partial<BenchmarkResult> = {}): BenchmarkResult {
  return {
    id: 'sample-open-en', date: '2026-12-20',
    model: { name: 'Sample Open 8B', id: 'sample/open-8b', version: null, maker: 'Sample Lab', open: true, compression: 'Q4_K_M' },
    engine: { name: 'LM Studio', version: '0.4.28' },
    settings: { contextTokens: 8_192, maxOutputTokens: 1_024, reasoning: 'off', temperature: 0 },
    computer: { kind: 'Mac Studio', chip: 'Apple M3 Ultra', memoryGb: 256 },
    lumenVersion: '0.6.0', promptVersion: 'p1', skill: null, language: 'en', testSet: 'sample-1',
    cases: 40, runs: 1, right: 34, wrong: 5, failed: 1,
    firstWordSeconds: 1.4, tokensPerSecond: 62.5, memory: { loadBytes: 5_000_000_000, peakBytes: 6_000_000_000 },
    cost: null, notes: null, record: `sha256:${'0'.repeat(64)}`, ...changes,
  };
}

/** Marks of 40 questions for that many right answers. The wrong ones come first, so a better model is right wherever a worse one is. */
export const marksFor = (right: number) => '1'.repeat(right).padStart(40, '0');

export const closedResult = (changes: Partial<BenchmarkResult> = {}) => sampleResult({
  id: 'sample-closed-en', model: { name: 'Sample Closed', id: 'sample-closed-1', version: null, maker: 'Sample Inc', open: false, compression: null },
  engine: { name: 'Sample API', version: null }, computer: null, memory: { loadBytes: null, peakBytes: null },
  cost: { usd: 0.42, priceDate: '2026-12-18' }, ...changes,
});

export const sampleFile = (results: BenchmarkResult[] = [sampleResult()], corrections: BenchmarkFile['corrections'] = []): BenchmarkFile => ({
  format: FORMAT, results, corrections,
  testSets: [{ version: 'sample-1', date: '2026-12-19', cases: { en: 40, vi: 40 }, privateCases: { en: 10, vi: 10 } }],
});

/** Code that makes a program believe it is a day on which the prices on record are fresh, for as long as the tests exist. */
export const PRICE_DAY = `{
  const Real = Date, shift = Real.parse('2026-12-28T03:00:00Z') - Real.now();
  globalThis.Date = class extends Real { constructor(...given) { if (given.length) super(...given); else super(Real.now() + shift); } static now() { return Real.now() + shift; } };
}`;

/** What the interface needs to know of a browser, in this language. Returns how to take it away again. */
export function pretendBrowser(language: 'en' | 'vi') {
  const before = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
  globalThis.document = { documentElement: {} } as Document;
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  return () => {
    globalThis.document = before.document;
    if (before.language) Object.defineProperty(navigator, 'language', before.language); else Reflect.deleteProperty(navigator, 'language');
  };
}

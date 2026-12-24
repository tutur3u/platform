import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { BenchmarkFile } from '../src/benchmark/format';
import { PUBLISHED } from '../src/benchmark/published';
import { closedResult, sampleFile, sampleResult } from './benchmark-sample';
import { browserPage, eventually, rest } from './browser-page';

const GIB = 1024 ** 3;
const page = browserPage(async () => Response.json({ values: {} }));
const root = () => page.document.querySelector('#root') as unknown as HTMLElement;
let stop = async () => {};
afterEach(async () => { await stop(); stop = async () => {}; });

async function show(file: BenchmarkFile, machine?: { memoryBytes: number; usableBytes: number }) {
  const [{ createRoot }, { TooltipProvider }, { Results }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tuturuuu/ui/tooltip'), import('../src/ui/routes/benchmark'), import('../src/ui/i18n'),
  ]);
  const app = createRoot(root());
  stop = async () => { app.unmount(); await rest(); };
  app.render(<I18nProvider><TooltipProvider><Results file={file} machine={machine} onSetUp={() => {}} /></TooltipProvider></I18nProvider>);
  await eventually(() => rows().length > 0);
}
const rows = () => [...root().querySelectorAll('tr[data-result]')].map((row) => row.getAttribute('data-result')!);
const places = () => [...root().querySelectorAll('tr[data-result] > td:first-child > span:first-child')].map((place) => place.textContent);
const press = async (text: string, inside = 'button') => {
  const found = [...root().querySelectorAll(inside)].find((button) => button.textContent === text);
  if (!found) throw new Error(`no ${text}`);
  found.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as unknown as Event);
  await rest();
};
const named = (id: string, right: number, usd: number | null) => closedResult({ id, right, wrong: 40 - right, failed: 0, model: { ...closedResult().model, id, name: id }, cost: usd === null ? null : { usd, priceDate: '2026-12-18' } });

test('sorts by any column, with what was not measured always at the end, and every model keeps its place', async () => {
  await show(sampleFile([named('a', 20, 2), named('b', 40, null), named('c', 36, 1)]));
  expect([rows(), places()]).toEqual([['b', 'c', 'a'], ['1', '2', '3']]);
  await press('Cost for 100 answers', 'th button');
  expect([rows(), places()]).toEqual([['c', 'a', 'b'], ['2', '3', '1']]);
  expect(root().querySelector('th[aria-sort]')?.getAttribute('aria-sort')).toBe('ascending');
  await press('Cost for 100 answers', 'th button');
  expect(rows()).toEqual(['a', 'c', 'b']);
  await press('Model', 'th button');
  expect(rows()).toEqual(['a', 'b', 'c']);
  await press('Right answers', 'th button');
  expect(rows()).toEqual(['b', 'c', 'a']);
  await press('Right answers', 'th button');
  expect(rows()).toEqual(['a', 'c', 'b']);
}, 30_000);

test('shows online models, those for a computer, or only what fits this one, and counts places anew', async () => {
  const big = sampleResult({ id: 'big', right: 20, wrong: 20, failed: 0, model: { ...sampleResult().model, id: 'big', name: 'Sample Big' }, memory: { loadBytes: 60e9, peakBytes: 70e9 } });
  await show(sampleFile([sampleResult(), big, named('online', 40, 1)]), { memoryBytes: 64 * GIB, usableBytes: 47 * GIB });
  expect(rows()).toEqual(['online', 'sample-open-en', 'big']);
  await press('Online');
  expect(rows()).toEqual(['online']);
  await press('On your computer');
  expect([rows(), places()]).toEqual([['sample-open-en', 'big'], ['1', '2']]);
  await press('Fits this computer');
  expect(rows()).toEqual(['sample-open-en']);
  await press('All');
  expect(rows()).toHaveLength(3);
}, 30_000);

test('offers no choice of kind where there is only one', async () => {
  await show(sampleFile([named('a', 20, 2), named('b', 40, 1)]));
  expect([...root().querySelectorAll('button')].map((button) => button.textContent)).not.toContain('On your computer');
}, 30_000);

test('every maker on the page has a colour of its own in light and dark, with letters that can be read on it', async () => {
  const { makerOf } = await import('../src/ui/components/maker-mark');
  for (const { model } of PUBLISHED.results) expect(makerOf(model.maker).key).not.toBe('other');
  expect([makerOf('Sample Lab'), makerOf(null), makerOf('toString')].map(({ key, letters }) => ({ key, letters }))).toEqual([{ key: 'other', letters: 'Sa' }, { key: 'other', letters: '?' }, { key: 'other', letters: 'to' }]);
  const css = readFileSync(new URL('../src/ui/components/maker-mark.css', import.meta.url), 'utf8');
  const light = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((sum, part, at) => { const own = Number.parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16) / 255; return sum + part * (own <= 0.04045 ? own / 12.92 : ((own + 0.055) / 1.055) ** 2.4); }, 0);
  const contrast = (one: string, two: string) => { const [a, b] = [light(one), light(two)].sort((x, y) => y - x); return (a! + 0.05) / (b! + 0.05); };
  const rules = [...css.matchAll(/^(\.dark )?\[data-maker(?:='([a-z-]+)')?\] \{ --maker: (#[0-9a-f]{6}); --maker-ink: (#[0-9a-f]{6}); \}$/gm)];
  expect(rules).toHaveLength(18);
  for (const [, dark, , colour, ink] of rules) {
    expect(contrast(colour!, ink!)).toBeGreaterThanOrEqual(4.5);
    // The card and the empty part of a bar, in both looks of the app.
    for (const behind of dark ? ['#211d26', '#141519', '#2a2530', '#1c1e23'] : ['#ffffff', '#fff1ee', '#f3f4f7']) expect(contrast(colour!, behind)).toBeGreaterThanOrEqual(3);
  }
  // Google purple, OpenAI grey, Anthropic orange, in light and dark.
  const parts = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
  for (const [, , key, colour] of rules) {
    const [r, g, b] = parts(colour!), spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (key === 'google') expect(b > r && r > g + 40).toBe(true);
    if (key === 'anthropic') expect(r > g + 80 && g > b + 40).toBe(true);
    expect(spread < 20).toBe(key === 'openai');
  }
  for (const dark of [undefined, '.dark ']) expect(new Set(rules.filter((rule) => rule[1] === dark).map((rule) => rule[3])).size).toBe(9);
});

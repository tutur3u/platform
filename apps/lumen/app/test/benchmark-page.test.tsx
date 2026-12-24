import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { renderToStaticMarkup } from 'react-dom/server';
import { EXAMPLES } from '../src/benchmark/examples';
import type { BenchmarkFile, BenchmarkResult } from '../src/benchmark/format';
import { compareResults, fitsComputer, newestTestSet, placesOf, PUBLISHED, withdrawn } from '../src/benchmark/published';
import { RIGHT_RESULT_WRONG_FORM, wrongKinds } from '../src/benchmark/reading';
import { I18nProvider } from '../src/ui/i18n';
import { enBenchmark } from '../src/ui/i18n/en-benchmark';
import { viBenchmark } from '../src/ui/i18n/vi-benchmark';
import { Results } from '../src/ui/routes/benchmark';
import { Chart } from '../src/ui/routes/benchmark/chart';
import { type ChartPoint, layoutChart, MARK, type Metric, PLACE } from '../src/ui/routes/benchmark/chart-layout';
import { Details } from '../src/ui/routes/benchmark/details';
import { ChartNotes, Method, Reading } from '../src/ui/routes/benchmark/method';
import { closedResult, marksFor, sampleFile, sampleResult } from './benchmark-sample';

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
const plain = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const words = (file: BenchmarkFile, machine?: typeof large) => plain(html(file, machine));
const entriesOf = (file: BenchmarkFile, language: 'en' | 'vi' = 'en') => compareResults(file, { testSet: newestTestSet(file)?.version ?? '', language, skill: false }).flatMap(({ entries }) => entries);
/** What a press on each row shows. */
const details = (file: BenchmarkFile, machine?: typeof large, language: 'en' | 'vi' = 'en') => renderToStaticMarkup(<I18nProvider><TooltipProvider>
  {entriesOf(file, language).map((entry) => <Details key={entry.result.id} file={file} entry={entry} machine={machine} onSetUp={() => {}} />)}</TooltipProvider></I18nProvider>);
/** The chart after a press on another figure. */
const chart = (file: BenchmarkFile, metric: Metric) => renderToStaticMarkup(<I18nProvider><TooltipProvider><Chart entries={entriesOf(file)} metric={metric} active={null} open={[]} onActive={() => {}} onOpen={() => {}} /></TooltipProvider></I18nProvider>);
/** What stands behind the small link. */
const explained = (file: BenchmarkFile, language: 'en' | 'vi' = 'en') => plain(renderToStaticMarkup(<I18nProvider>
  <Reading results={entriesOf(file, language).map(({ result }) => result)} testSet={newestTestSet(file)!} language={language} onLocal={() => {}} /><ChartNotes results={entriesOf(file, language).map(({ result }) => result)} /><Method language={language} /></I18nProvider>));

describe('the Benchmark page', () => {
  test('says there are no final results yet, and still shows who tests, how, and examples', () => {
    const text = words(sampleFile([]));
    for (const part of ['No final results yet', 'Tuturuuu made these tests', 'How we test', 'Checked by a fixed rule', 'Who orders the shelves?']) expect(text).toContain(part);
    expect(text).not.toContain('Ai đặt kệ sách?');
    expect(html(sampleFile([]))).not.toContain('<table');
    if (!PUBLISHED.results.length) expect(words(PUBLISHED)).toContain('No final results yet');
  });

  test('shows score, range, cost and speed at once, and the rest after a press', () => {
    const file = sampleFile([sampleResult(), closedResult({ right: 35, wrong: 5, failed: 0, cost: { usd: 0.115, priceDate: '2026-12-18' } })]), text = words(file, large);
    for (const part of ['Sample Open 8B', 'Sample Closed', '85%', '71–93', '1.4s', '63 tokens/s', 'No charge', '$0.29', '6 GB', 'Mac Studio', 'Sample Lab', 'On your computer', 'Online', 'Prices on 18 Dec 2026', 'Tested by us. The makers aren&#x27;t involved.']) expect(text).toContain(part);
    expect(text).toContain('34 of 40 right, 85%. The true score is probably between 71% and 93%.');
    const more = plain(details(file, large));
    for (const part of ['sample/open-8b', 'sample-closed-1', '20 Dec 2026', 'Mac Studio, Apple M3 Ultra, 256 GB', 'Sample Inc&#x27;s servers', '34 · 5 · 1', '6 GB', '$0.115']) expect(more).toContain(part);
    // The exact name, the computer and the explanations wait for a press.
    expect(text).not.toMatch(/sample-closed-1|M3 Ultra|Checked by a fixed rule/);
    expect(explained(file)).toContain('a laptop is usually slower');
  });

  test('has a dot for every model it can place, and says that others are left out', () => {
    const file = sampleFile([sampleResult(), closedResult({ right: 35, wrong: 5, failed: 0, cost: { usd: 0.115, priceDate: '2026-12-18' } }), closedResult({ id: 'slow', tokensPerSecond: null, model: { ...closedResult().model, id: 'b', name: 'Sample Untimed' } })]), page = html(file);
    expect(page.match(/<g role="button"/g)).toHaveLength(2);
    expect(page).toContain('Sample Closed: 35 of 40 right, 88% (range 74% to 95%). Speed: 63 tokens/s');
    expect(explained(file)).toContain('A model we did not measure for a figure is not in that chart.');
    expect(plain(page)).toContain('Can run on your computer');
    expect(words(sampleFile([closedResult()]))).not.toContain('Can run on your computer');
  });

  test('numbers the models by score, and puts a band around those too close to the first', () => {
    const other = (right: number, id = 'other') => closedResult({ id, right, wrong: 40 - right, failed: 0, marks: marksFor(right), model: { ...closedResult().model, id, name: `Sample ${id}` } });
    const close = words(sampleFile([other(40, 'a'), other(36, 'b')]));
    expect(close).toMatch(/Without reasoning Too close to call .*Place 1, too close to call .*Sample a.*Place 2, too close to call .*Sample b/);
    expect(close).toContain('the difference from the first could be chance');
    const clear = words(sampleFile([other(40, 'a'), other(30, 'b')]));
    expect(clear).toMatch(/Place 1 .*Sample a.*Place 2 .*Sample b/);
    expect(clear).not.toMatch(/too close|With reasoning/i);
    // The same score is the same place, and the next one counts both.
    const lists = compareResults(sampleFile([other(40, 'a'), other(40, 'b'), other(9, 'c')]), { testSet: 'sample-1', language: 'en' });
    expect([...placesOf(lists)]).toEqual([['a', { place: 1, close: true }], ['b', { place: 1, close: true }], ['c', { place: 3, close: false }]]);
  });

  test('ranks models that reasoned apart from those that did not', () => {
    const thinker = closedResult({ id: 'thinker', right: 40, wrong: 0, failed: 0, marks: marksFor(40), model: { ...closedResult().model, id: 't', name: 'Sample Thinker' }, settings: { ...closedResult().settings, reasoning: 'low' } });
    const file = sampleFile([sampleResult({ marks: marksFor(34) }), thinker]), page = html(file), text = plain(page);
    expect(text).toMatch(/Without reasoning .*Place 1 .*Sample Open 8B.*With reasoning .*Place 1 .*Sample Thinker/);
    expect(text).toContain('their places don&#x27;t compare');
    // The chart shows both, so there the name says it.
    expect(page).toContain('aria-label="Sample Thinker, with reasoning: 40 of 40 right');
    expect(text).not.toContain('Too close to call');
  });

  test('says what was not measured, and never shows it as nothing', () => {
    const unknown: Partial<BenchmarkResult> = { firstWordSeconds: null, tokensPerSecond: null, memory: { loadBytes: null, peakBytes: null } };
    const text = words(sampleFile([sampleResult(unknown)]), large);
    // Speed, first word and memory in their columns, and the speed once more under the name for a phone.
    expect(text.split('Not measured')).toHaveLength(5);
    expect(plain(details(sampleFile([sampleResult(unknown)]), large))).not.toMatch(/Fits|Too big|Tight/);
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
    expect(details(sampleFile(), large)).toContain('Set up Sample Open 8B');
    expect(details(sampleFile(), small)).toContain('Too big for this computer');
    expect(details(sampleFile(), small)).not.toContain('Set up Sample Open 8B');
    expect(details(sampleFile([closedResult()]), large)).not.toContain('Set up Sample');
  });

  test('works in Vietnamese and uses no inline styles', () => {
    speak('vi');
    try {
      const file = sampleFile([sampleResult({ language: 'vi' })]);
      expect(details(file, large, 'vi')).toContain('Vừa với máy này');
      expect(words(file)).toContain('Hạng 1');
      expect(words(sampleFile([]))).toContain('Ai đặt kệ sách?');
    } finally { speak('en'); }
    expect(html(sampleFile(), large) + details(sampleFile(), large)).not.toContain('style=');
  });
});

test('says where the speed comes from for each kind of model that is shown', () => {
  const online = 'For an online service, speed is what we saw over our own connection', local = 'speed and memory belong to the computer named under it';
  for (const [results, shown] of [[[sampleResult(), closedResult()], [online, local]], [[closedResult()], [online]], [[sampleResult()], [local]]] as const) {
    const text = explained(sampleFile([...results]));
    for (const part of [online, local]) expect(text.includes(part)).toBe((shown as readonly string[]).includes(part));
  }
});

describe('the chart', () => {
  const text = { tick: (value: number) => `$${value}`, free: 'No charge', title: 'Cost for 100 answers' };
  const point = (id: number, changes: Partial<ChartPoint> = {}): ChartPoint => ({ id: String(id), name: `Sample ${id}`, value: 0.01 * 2 ** (id % 7), share: 0.99 - id * 0.02, low: 0.85 - id * 0.02, high: 1 - id * 0.01, ...changes });
  const twelve = Array.from({ length: 12 }, (_, id) => point(id, id > 9 ? { value: null } : {}));

  test.each([[340, 'cost', 1], [760, 'cost', 3], [1_400, 'cost', 12], [340, 'speed', 1], [760, 'speed', 6]] as const)('keeps every dot and name inside, and no name over another name or dot (%i px, %s, at least %i names)', (width, metric, least) => {
    const { points, left, right, top, bottom, lane, start } = layoutChart(metric === 'cost' ? twelve : twelve.map((item, id) => ({ ...item, value: 40 + id * 37 % 200 })), { metric, width, height: 340, text });
    const boxes = points.flatMap(({ label, name }) => label ? [{ left: label.end ? label.x - name.length * 6.4 : label.x, right: label.end ? label.x : label.x + name.length * 6.4, top: label.y - 7, bottom: label.y + 7 }] : []);
    for (const { x, y, value } of points) {
      expect(x).toBeGreaterThanOrEqual(value === null ? left : start);
      expect(x).toBeLessThanOrEqual(value === null ? lane!.right : right);
      expect(y).toBeGreaterThanOrEqual(top);
      expect(y).toBeLessThanOrEqual(bottom);
    }
    for (const [at, box] of boxes.entries()) {
      expect(box.right).toBeLessThanOrEqual(width);
      for (const other of boxes.slice(at + 1)) expect(box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top).toBe(false);
    }
    // Nor over a range, which is a line. With room, names still find a place.
    for (const box of boxes) for (const { x, top: high, bottom: low } of points) expect(box.left < x + 2 && box.right > x - 2 && box.top < low && box.bottom > high).toBe(false);
    expect(boxes.length).toBeGreaterThanOrEqual(least);
  });

  test('puts more to the right what costs more, on round ticks, also with one model or only free ones', () => {
    const { points, columns } = layoutChart([point(0, { value: 0.003 }), point(1, { value: 3 })], { metric: 'cost', width: 760, height: 340, text });
    expect(points[0]!.x).toBeLessThan(points[1]!.x);
    expect(columns.length).toBeGreaterThan(2);
    for (const { value } of columns) expect(['1', '2', '3', '5']).toContain(value.toExponential().split('e')[0]!);
    for (const list of [[point(0)], [point(0, { value: null })], [point(0, { share: 0, low: 0, high: 0.1 })]]) for (const metric of ['cost', 'speed'] as const) {
      if (metric === 'speed' && list[0]!.value === null) continue;
      const layout = layoutChart(list, { metric, width: 340, height: 340, text });
      expect([...layout.points.flatMap(({ x, y, top, bottom }) => [x, y, top, bottom]), ...layout.columns.map(({ x }) => x), ...layout.rows.map(({ y }) => y)].every(Number.isFinite)).toBe(true);
    }
  });

  /** As written in Vietnamese, which needs the most room. */
  const long = { tick: (value: number) => new Intl.NumberFormat('vi', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(value), free: 'Không tính phí', title: 'Chi phí cho 100 câu trả lời' };

  test.each([300, 326, 366, 700, 1_300])('no amount on the axis touches another or leaves the chart (%i px)', (width) => {
    for (const list of [twelve, twelve.slice(0, 9), [point(0, { value: 0.0015 }), point(1, { value: 1.55 }), point(2, { value: null })]]) {
      const { columns, lane } = layoutChart(list, { metric: 'cost', width, height: 340, text: long });
      const boxes = columns.map(({ value, x }) => ({ left: x - long.tick(value).length * 3.2, right: x + long.tick(value).length * 3.2 }));
      if (lane) boxes.unshift({ left: (lane.left + lane.right) / 2 - long.free.length * 3.2, right: (lane.left + lane.right) / 2 + long.free.length * 3.2 });
      expect(columns.length).toBeGreaterThan(0);
      for (const [at, box] of boxes.entries()) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        if (at) expect(box.left).toBeGreaterThan(boxes[at - 1]!.right);
      }
    }
  });

  // Beside the lane for models that cost nothing the scale is short, and its title would reach under the round button.
  test.each([200, 218, 234, 260, 288, 760])('the title of the scale ends inside the drawing (%i px)', (width) => {
    const { title } = layoutChart([null, null, 0.001805, 0.051775].map((value, id) => point(id, { value })), { metric: 'cost', width, height: 340, text: long });
    expect(title + long.title.length * 3.2).toBeLessThanOrEqual(width);
    expect(title - long.title.length * 3.2).toBeGreaterThanOrEqual(0);
  });

  // The published prices of the Vietnamese questions on the narrowest phones: one amount says nothing about the distance between two dots.
  test.each([218, 234, 260, 288])('keeps at least two amounts on a narrow phone in Vietnamese (%i px)', (width) => {
    const amounts = (...values: number[]) => layoutChart(values.map((value, id) => point(id, { value })), { metric: 'cost', width, height: 340, text: long }).columns;
    const columns = amounts(0.001805, 0.0036825, 0.051775);
    expect(columns.length).toBeGreaterThan(1);
    for (const [at, { value, x }] of columns.entries()) if (at) expect(x - columns[at - 1]!.x).toBeGreaterThan((long.tick(value).length + long.tick(columns[at - 1]!.value).length) * 3.2);
    // No two round amounts fit between these, so the prices themselves stand there.
    if (width === 288) expect(amounts(0.004, 0.006).map(({ value }) => value)).toEqual([0.004, 0.006]);
  });

  test('says that the scale is not even wherever two prices differ, and names both ends where only one amount fits', () => {
    const priced = (id: string, usd: number) => closedResult({ id, model: { ...closedResult().model, id, name: `Sample ${id}` }, cost: { usd, priceDate: '2026-12-18' } });
    const near = sampleFile([priced('a', 0.008), priced('b', 0.0084)]), far = sampleFile([priced('a', 0.008), priced('b', 0.8)]), close = plain(chart(near, 'cost'));
    for (const file of [near, far]) expect(explained(file)).toContain('The cost scale is not even');
    expect(close).toContain('The costs here go from $0.02 to $0.021.');
    expect(plain(chart(far, 'cost'))).not.toContain('The costs here go from');
    for (const same of [[priced('a', 0.008), priced('b', 0.008)], [sampleResult()]]) expect(plain(chart(sampleFile(same), 'cost')) + explained(sampleFile(same))).not.toMatch(/The cost scale is not even|The costs here go from/);
  });

  test('a note goes under its name where both do not fit in one line', () => {
    const lines = (width: number) => layoutChart([point(0, { name: 'Sample 3.8 Flash', note: 'có suy luận', value: 119, share: 0.975, low: 0.87, high: 1 }), point(1, { value: 171, share: 0.875, low: 0.74, high: 0.95 })], { metric: 'speed', width, height: 340, text }).points[0]!.label?.lines;
    expect(lines(1_100)).toEqual(['Sample 3.8 Flash, có suy luận']);
    expect(lines(326)).toEqual(['Sample 3.8 Flash,', 'có suy luận']);
  });

  test('marks that would cover each other stand aside, near their places, and all others stay on theirs', () => {
    const { points } = layoutChart([point(0, { value: 100 }), point(1, { value: 101, share: 0.98 }), point(2, { value: 180 })], { metric: 'speed', width: 760, height: 340, text });
    expect(points[2]!.mark).toEqual({ x: points[2]!.x, y: points[2]!.y });
    for (const { x, y, mark } of points.slice(0, 2)) expect(Math.hypot(mark.x - x, mark.y - y)).toBeLessThan(4 * MARK);
  });

  test.each([[218, 6, 'speed'], [288, 12, 'speed'], [288, 9, 'cost'], [760, 12, 'cost'], [1_100, 24, 'speed']] as const)('no logo covers another, a place or the edge (%i px, %i models, %s)', (width, count, metric) => {
    const many = Array.from({ length: count }, (_, id) => point(id, { value: metric === 'cost' ? 0.01 * 2 ** (id % 7) : 90 + id * 37 % 100, share: 0.99 - (id * 7 % count) * 0.012, low: 0.7, high: 1 }));
    const { points, bottom } = layoutChart(many, { metric, width, height: 340, text });
    for (const [at, { x, y, mark, touching }] of points.entries()) {
      expect(touching).toEqual([]);
      expect(mark.x - MARK).toBeGreaterThan(0);
      expect(mark.x + MARK).toBeLessThanOrEqual(width);
      expect(mark.y - MARK).toBeGreaterThan(0);
      expect(mark.y + MARK).toBeLessThanOrEqual(bottom + MARK);
      for (const other of points.slice(at + 1)) expect(Math.hypot(mark.x - other.mark.x, mark.y - other.mark.y)).toBeGreaterThanOrEqual(2 * MARK);
      // The exact place can be seen: under its own mark, or free beside it.
      for (const other of points) if (other.mark.x !== x || other.mark.y !== y) expect(Math.hypot(other.mark.x - x, other.mark.y - y)).toBeGreaterThanOrEqual(MARK + PLACE);
    }
  });

  test('marks without any room know each other', () => {
    const same = (id: string) => closedResult({ id, model: { ...closedResult().model, id, name: `Sample ${id}` } });
    expect(chart(sampleFile([same('a'), same('b')]), 'speed')).not.toContain('Also here');
    const { points } = layoutChart(Array.from({ length: 90 }, (_, id) => point(id, { value: 100, share: 0.9, low: 0.8, high: 1 })), { metric: 'speed', width: 218, height: 340, text });
    expect(points.some(({ touching }) => touching.length > 0)).toBe(true);
    for (const { id, touching } of points) for (const other of touching) expect(points.find((item) => item.id === other)!.touching).toContain(id);
  });

  test('a mark is the logo of its maker, whole and on a tile, and letters only for a maker without one', () => {
    const by = (maker: string | null, id = 'a') => closedResult({ id, model: { ...closedResult().model, id, name: `Sample ${id}`, maker } });
    const inside = (maker: string | null) => /<g pointer-events="none">(.*?)<\/g>/.exec(chart(sampleFile([by(maker)]), 'speed').split('<g role="button"')[1]!)![1]!;
    for (const [maker, key] of [['Google', 'google'], ['OpenAI', 'openai'], ['Anthropic', 'anthropic']] as const) {
      const mark = inside(maker), [, x, y, side] = /<image href="[^"]+" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="\3"/.exec(mark)!.map(Number), [, cx, cy, r] = /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" class="maker-tile"/.exec(mark)!.map(Number);
      expect(mark).toContain(`href="/assets/maker-${key}.svg"`);
      expect(mark).not.toContain('<text');
      // Its corners lie inside the round tile, so the ring cuts nothing off.
      expect(Math.hypot(x! + side! / 2 - cx!, y! + side! / 2 - cy!)).toBeLessThan(0.01);
      expect(side! / 2 * Math.SQRT2).toBeLessThanOrEqual(r! + 0.01);
    }
    for (const [maker, letters] of [['Recursive', 'Re'], ['Sample Lab', 'Sa'], [null, '?']] as const) { expect(inside(maker)).toContain(`>${letters}</text>`); expect(inside(maker)).not.toContain('<image'); }
  });

  test('a press means the nearest mark, also where marks crowd or share a place', () => {
    const crowd = [...twelve, point(3), point(12, { value: 0.081, share: 0.925 })], { points } = layoutChart(crowd, { metric: 'cost', width: 326, height: 340, text });
    const within = (area: string, x: number, y: number) => {
      const corners = area.split(' ').map((pair) => pair.split(',').map(Number) as [number, number]);
      return corners.length > 2 && corners.every(([ax, ay], at) => { const [bx, by] = corners[(at + 1) % corners.length]!; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= -0.5; });
    };
    for (const { mark: { x, y } } of points) for (const [dx, dy] of [[0, 0], [5, 3], [-4, 6], [9, -9]] as const) {
      const far = ({ mark }: { mark: { x: number; y: number } }) => Math.hypot(mark.x - x - dx, mark.y - y - dy), nearest = Math.min(...points.map(far));
      const hit = points.filter(({ area }) => within(area, x + dx, y + dy));
      expect(hit.length).toBeGreaterThan(0);
      for (const point of hit) expect(far(point)).toBeLessThan(nearest + 1.5);
    }
    // Two in one place: each has a part of its own.
    const [one, two] = [points[3]!, points[12]!];
    expect([one.x, one.y]).toEqual([two.x, two.y]);
    expect(one.area).not.toBe(two.area);
  });

  test('a service takes none of your own memory, which is said and not called unmeasured', () => {
    const file = sampleFile([sampleResult(), closedResult(), sampleResult({ id: 'b', memory: { loadBytes: null, peakBytes: null }, model: { ...sampleResult().model, id: 'b', name: 'Sample Unweighed' } })]);
    expect(chart(file, 'memory').match(/<g role="button"/g)).toHaveLength(1);
    expect(explained(file)).toContain('take none of your memory');
  });

  test('no mark covers the letters of a name', () => {
    const { points } = layoutChart(twelve, { metric: 'cost', width: 760, height: 340, text });
    for (const { label, name } of points) if (label) for (const { mark: { x, y } } of points) {
      const left = label.end ? label.x - name.length * 6.4 : label.x;
      expect(left < x + MARK && left + name.length * 6.4 > x - MARK && label.y - 7 < y + MARK && label.y + 7 > y - MARK).toBe(false);
    }
  });

  test('nothing drawn over the areas takes a press, except a name', () => {
    const dots = html(sampleFile([sampleResult(), closedResult()])).split('<g role="button"').slice(1).map((part) => part.split('</svg>')[0]!);
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      const [, still] = /<g pointer-events="none">(.*?)<\/g>/.exec(dot)!, rest = dot.replace(/<g pointer-events="none">.*?<\/g>/, '');
      expect(still).toMatch(/<circle.*var\(--maker\)/);
      expect(rest).toContain('<polygon');
      expect(rest).not.toMatch(/<(?:circle|line|rect|path)/);
    }
  });
});

const inBoth = (file: BenchmarkFile) => (['en', 'vi'] as const).map((language) => {
  speak(language);
  try { return { language, html: html(file), words: words(file) }; } finally { speak('en'); }
});

test('says at once who tested and that the settings differ, and explains the rest behind one link, in both languages', () => {
  const runs = (['en', 'vi'] as const).flatMap((language) => [
    closedResult({ id: `off-${language}`, language, right: 34, wrong: 6, failed: 0 }),
    closedResult({ id: `low-${language}`, language, right: 39, wrong: 1, failed: 0, model: { ...closedResult().model, name: 'Sample Thinker', id: 'sample-thinker' }, settings: { ...closedResult().settings, reasoning: 'low' } }),
  ]);
  const file = sampleFile(runs), [en, vi] = inBoth(file);
  for (const part of ['Tested by us. The makers aren&#x27;t involved.', 'This compares small and mid-size models.', 'How we test and how to read this', 'Reasoning: Low', 'Prices on 18 Dec 2026', 'Names and logos belong to their owners.']) expect(en!.words).toContain(part);
  for (const part of ['Chúng tôi tự kiểm tra. Các hãng không tham gia.', 'Trang này so sánh các mô hình cỡ nhỏ và vừa.', 'Cách kiểm tra và cách đọc kết quả', 'Suy luận: Thấp', 'Giá ngày 18 thg 12, 2026', 'Tên và logo thuộc về chủ sở hữu của chúng.']) expect(vi!.words).toContain(part);
  for (const part of ['40 questions in each language, each asked once.', 'a difference of one or two questions means little.', 'not ranked against the others', '10 of the 40 questions stay private, so others cannot repeat the test exactly.', 'some models cannot switch it off', 'with other questions and other scoring',
    'does not mean equally good', 'exact paired test', 'How to read the chart', 'For Sample Thinker, the time to the first word includes reasoning.']) expect(explained(file)).toContain(part);
  speak('vi');
  try {
    for (const part of ['Mỗi ngôn ngữ có 40 câu hỏi, mỗi câu hỏi một lần.', '10 trong 40 câu hỏi được giữ kín', 'Với Sample Thinker, thời gian đến từ đầu tiên gồm cả thời gian suy luận.']) expect(explained(file, 'vi')).toContain(part);
  } finally { speak('en'); }
  expect(enBenchmark['bench.byUs']).toBe('Tested by us. Not connected with or approved by the makers of these models.');
  expect(viBenchmark['bench.byUs']).toContain('không được họ phê duyệt');
  expect(plain(details(file))).toContain('First word, with reasoning');
  // Another level is named in the details and nowhere else.
  const more = sampleFile([...runs, { ...runs[1]!, id: 'medium-en', right: 36, wrong: 4, settings: { ...runs[1]!.settings, reasoning: 'medium' } }]);
  expect(words(more)).toContain('Reasoning: Medium');
  expect(words(more)).not.toContain('Reasoning: Low');
  expect(plain(details(more))).toMatch(/Other levels of reasoning, not ranked Low · .*39 of 40 right/);
  expect(explained(more)).toContain('medium where its maker offers it, otherwise the nearest one');
  expect(explained(sampleFile([closedResult()]))).not.toContain('includes reasoning');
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
    for (const { language, words: text, html: first } of inBoth(file)) {
      const more = details(file, undefined, language), page = first + more + explained(file, language);
      for (const { model } of live(file, language)) { expect(text).toContain(model.name); expect(more).toContain(model.id); }
      for (const name of gone(file, language)) expect(page).not.toContain(name);
      // Names stand in plain text: in no heading, and a logo only stands beside one.
      const headings = [...page.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gs)].map(([, inside]) => inside).join(' ');
      for (const { model } of file.results) for (const name of [model.name, model.id, model.maker]) if (name) expect(headings).not.toContain(name);
      expect(page).not.toMatch(/<picture|style=/);
      // The only pictures are the logos packed with the app, which say nothing of their own.
      for (const [picture] of page.matchAll(/<img[^>]*>/g)) expect(picture).toMatch(/^<img src="\/assets\/maker-[a-z0-9-]+\.svg" alt=""/);
      for (const [, mark] of page.matchAll(/<svg data-maker[^>]*>(.*?)<\/svg>/gs)) expect(mark).not.toMatch(/<path|<use/);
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

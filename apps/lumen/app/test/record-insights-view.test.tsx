import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { type Apply, type Evidence, type Guidance, type Insight, type InsightKind, INSIGHTS_SHOWN } from '../src/guidance/types';
import type { GuidanceActions } from '../src/ui/guidance-api';
import type { Collection, StoredRecord } from '../src/ui/types';
import { browserPage } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fields = [{ key: 'name', label: 'Name', type: 'text' }, { key: 'status', label: 'Status', type: 'choice', options: ['active', 'done'] }, { key: 'due', label: 'Due', type: 'date' }];
const collection = { id: 'projects', name: 'Projects', kind: 'dataset', fields } as unknown as Collection;
const record = { id: 'plan', collectionId: 'projects', data: { name: 'Opening', status: 'active', due: '2027-01-05' }, createdAt: 1, updatedAt: 1 } as StoredRecord;
const shelves = { id: 'shelves', collectionId: 'projects', title: 'Order shelves' };
const at = Date.UTC(2026, 11, 1, 5);
const make = (kind: InsightKind, evidence: Evidence[], more: Partial<Insight> = {}): Insight => ({ kind, key: `insight:${kind}:plan`, state: `insight:${kind}:plan@2`, record: null, n: 2, evidence, ...more });
const ALL: Insight[] = [
  make('clash', [{ record: null, value: 'Harbour library', at, source: 'person' }, { record: shelves, value: 'Quay seven', at, source: 'record' }], { label: 'Venue' }),
  make('changed', [{ record: null, at, from: '2027-01-01', to: '2027-01-05', by: 'import' }], { field: 'due' }),
  make('order', [{ record: shelves, date: '2027-01-12' }], { n: 1, date: '2027-01-05', field: 'due' }),
  make('waiting', [{ record: null, at }], { n: 23, field: 'status', value: 'waiting', least: true }),
  make('moved', [{ record: shelves, at, from: '2026-12-20', to: '2027-01-05' }], { record: shelves, n: 3, days: 49, date: '2027-01-05', field: 'due' }),
  make('wrapped', [{ record: shelves }], { field: 'status', value: 'active', finish: 'done' }),
  make('quiet', [{ record: null, at }], { n: 41, days: 1, field: 'status', value: 'active' }),
];

async function show(insights: Insight[], language: 'en' | 'vi' = 'en') {
  const { I18nProvider, useI18n } = await import('../src/ui/i18n');
  const { InsightRow, useShown } = await import('../src/ui/components/record-insights');
  const done: { applied: Apply[]; gone: string[]; opened: string[]; asked: string[] } = { applied: [], gone: [], opened: [], asked: [] };
  const guidance = { busy: false, apply: (body: Apply) => done.applied.push(body), dismissForGood: (key: string) => done.gone.push(key), ask: (text: string) => done.asked.push(text) } as unknown as GuidanceActions;
  function List({ data, answers, late }: { data: Pick<Guidance, 'insights'>; answers: number; late: boolean }) {
    const { setLanguage, language: now } = useI18n();
    if (now !== language) queueMicrotask(() => setLanguage(language));
    const { shown, waiting, showAll } = useShown(data, answers, late);
    return <><button type="button" data-new="" onClick={showAll}>{waiting}</button>
      <ul>{shown.map((insight) => <InsightRow key={insight.key} insight={insight} record={record} collection={collection} title="Opening" guidance={guidance} onOpen={({ id }) => done.opened.push(id)} />)}</ul></>;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['collections'], [collection]);
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  const draw = (given: Insight[], answers = 0, late = false) => act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><List data={{ insights: given }} answers={answers} late={late} /></I18nProvider></QueryClientProvider>));
  const buttons = () => [...place.querySelectorAll('button')] as unknown as HTMLButtonElement[];
  return {
    done, draw, text: () => place.textContent ?? '', rows: () => place.querySelectorAll('ul > li').length, waiting: () => place.querySelector('[data-new]')!.textContent,
    press: (name: string, nth = 0) => act(async () => { buttons().filter((item) => item.textContent === name || item.title === name)[nth]!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true })); }),
    names: () => buttons().map((item) => item.getAttribute('aria-label') ?? item.textContent), start: () => draw(insights), end: () => act(async () => { root.unmount(); place.remove(); }),
  };
}

test('every insight says what was found, why, how sure it is and a next step, in both languages', async () => {
  const texts: string[] = [];
  for (const [language, why] of [['en', 'Why'], ['vi', 'Vì sao']] as const) {
    let [told, rows] = ['', 0];
    for (let from = 0; from < ALL.length; from += INSIGHTS_SHOWN) {
      const few = ALL.slice(from, from + INSIGHTS_SHOWN);
      const view = await show(few, language);
      await view.start();
      await act(async () => {});
      for (let nth = 0; nth < few.length; nth += 1) await view.press(why, nth);
      told += view.text();
      rows += view.rows();
      await view.end();
    }
    expect(rows).toBe(ALL.length + 8);
    expect(told).not.toMatch(/\{\w+\}|undefined|null|NaN|Invalid/);
    texts.push(told);
  }
  for (const said of ['2 values for Venue', '“Harbour library” and “Quay seven” are both saved as true now.', 'Due was changed by an import', '1 Jan 2027', 'A linked task is due after this', 'Waiting for at least 23 days',
    'Put off 3 times', '49 days later than first planned.', 'All 2 linked tasks are done', 'Mark as Done', 'Nothing changed for 41 days', 'almost every day', 'See the timeline', 'The reason is not known.']) expect(texts[0]).toContain(said);
  for (const said of ['Venue có 2 giá trị', 'Đã dời hạn 3 lần', 'Không biết lý do.']) expect(texts[1]).toContain(said);
});

test('a press does one thing: a task hides it as it is now, dismissing is for good, evidence opens its record', async () => {
  const view = await show([ALL[4]!, ALL[5]!]);
  await view.start();
  await view.press('Make a task');
  await view.press('Mark as Done');
  await view.press('Dismiss for good');
  await view.press('Order shelves');
  // The task holds the record's title and nothing else that was found.
  expect(view.done).toEqual({ gone: ['insight:moved:plan'], opened: ['shelves'], asked: [], applied: [
    { do: 'task', title: 'Decide whether “Order shelves” still goes ahead, and when', keys: ['insight:moved:plan@2'] },
    { do: 'set', record: 'plan', field: 'status', value: 'done', keys: ['insight:wrapped:plan@2'] },
  ] });
  // Buttons that read the same say which insight they are about.
  const names = view.names();
  expect(new Set(names).size).toBe(names.length);
  await view.end();
});

test('what is found while a record is read waits for a press, what follows from an answer does not', async () => {
  const [first, second, third] = ALL as [Insight, Insight, Insight];
  const view = await show([first]);
  await view.start();
  expect([view.rows(), view.waiting()]).toEqual([1, '0']);
  await view.draw([first, second]);
  expect([view.rows(), view.waiting()]).toEqual([1, '1']);
  await view.press('1');
  expect([view.rows(), view.waiting()]).toEqual([2, '0']);
  await view.draw([second, third], 1);
  expect([view.rows(), view.waiting()]).toEqual([2, '0']);
  // That answer is used up: the next one that comes by itself waits again.
  await view.draw([second, third, first], 1);
  expect([view.rows(), view.waiting()]).toEqual([2, '1']);
  await view.end();
  // Three at once. A stronger one waits and pushes nothing away that is being read, until the button is pressed.
  const full = await show(ALL.slice(1, 5));
  await full.start();
  expect([full.rows(), full.waiting()]).toEqual([3, '0']);
  await full.draw(ALL.slice(0, 5));
  expect([full.rows(), full.waiting(), full.text().includes('2 values for Venue'), full.text().includes('Waiting for')]).toEqual([3, '1', false, true]);
  await full.press('1');
  expect([full.rows(), full.waiting(), full.text().includes('2 values for Venue'), full.text().includes('Waiting for')]).toEqual([3, '0', true, false]);
  // One that is no longer true goes at once.
  await full.draw(ALL.slice(1, 5));
  expect([full.rows(), full.waiting()]).toEqual([2, '1']);
  await full.end();
  const late = await show([first]);
  await late.draw([first], 0, true);
  expect([late.rows(), late.waiting()]).toEqual([0, '1']);
  await late.end();
});

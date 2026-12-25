import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { budgetAlert, monthAhead } from '../src/insights/budget';
import { isFree } from '../src/insights/free';
import { dispatch } from '../src/server/router';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { periodOf, stepEnd, stepStart, stepText } from '../src/ui/lib/usage-period';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const DAY = 86_400_000;
let app: ReturnType<typeof openApp> | undefined;
const page = browserPage((url, init) => dispatch(app!.routes, new Request(`http://localhost${url}`, init)).then((value) => Response.json(value), () => Response.json({ error: 'not_found' }, { status: 404 })));
const doc = page.document as unknown as Document;
const root = () => doc.getElementById('root')!;
const all = (selector: string, from: ParentNode = doc) => [...from.querySelectorAll(selector)] as HTMLElement[];
const send = (target: Element | undefined, type: string, more: object = {}) => target!.dispatchEvent(Object.assign(new page.Event(type, { bubbles: true, cancelable: true }), more) as unknown as Event);
const named = (label: string) => all('button, summary, [role=menuitem], [role=menuitemradio], [role=radio]').find((item) => (item.getAttribute('aria-label') ?? item.textContent) === label);
const text = () => (root().textContent ?? '').replace(/\u00a0/g, ' ');

// A menu and a field with choices need these two of their page.
const own = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const values = { CustomEvent: (page as unknown as { CustomEvent: unknown }).CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterAll(() => { for (const [name, found] of own) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });

let stop: (() => Promise<void>) | undefined;
afterEach(async () => { await stop?.(); stop = undefined; });

/** The page with invented figures: a cloud model, a local one and a request nobody has a price for. */
async function open(part?: string, monthly?: number, selected: 'usage' | 'storage' | 'health' = 'usage', ready = '3 requests', cloud = 2_460_000_000) {
  const data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:', fetch: (async () => new Response('{}', { status: 401 })) as never });
  const add = app.db.query(`INSERT INTO ai_usage (ts, operation, provider, model, input_tokens, output_tokens, total_tokens, cost_nanos, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1000)`);
  const now = Date.now();
  add.run(now - 3000, 'ask', 'google', 'gemini-helium', 6_000, 1_000, 7_000, cloud);
  add.run(now - 2000, 'process', 'ollama', 'gemma4:e4b-it-qat', 500, 200, 700, 0);
  add.run(now - 1000, 'ask', 'openai', 'gpt-unlisted', 30, 4, 34, null);
  if (monthly) app.store.setSetting('budget.monthly', String(monthly));
  const log = (level: 'info' | 'error', event: string, extra?: Record<string, number>) => app!.logger.log(level, 'app' as never, event, event, extra);
  log('error', 'provider_error'); log('info', 'retry'); log('info', 'cache_hit', { count: 1510 }); log('info', 'generation', { latencyMs: 4_400 });
  const [{ createRoot }, query, router, { InsightsView }, { SettingsPage }, { I18nProvider }, { TooltipProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/insights-view'),
    import('../src/ui/components/page'), import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'),
  ]);
  const seen = { logs: 0, retention: 0 };
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const View = () => <SettingsPage><InsightsView part={part} selected={selected} change={() => {}} openLogs={() => { seen.logs++; }} openRetention={() => { seen.retention++; }} /></SettingsPage>;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: View }), history: router.createMemoryHistory() });
  const drawn = createRoot(root());
  drawn.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  stop = async () => { drawn.unmount(); await rest(); client.clear(); app!.close(); app = undefined; data.cleanup(); };
  await eventually(() => text().includes(ready));
  return seen;
}

describe('every figure and action of the page before this one', () => {
  test('is in view, one step away, or under Details', async () => {
    const seen = await open();
    // In view without opening anything.
    for (const words of ['Estimated cost · This month', '$2.46', '3 requests', '7,734 tokens', 'Errors: 1', '1 without a price', 'Set a monthly limit']) expect(text()).toContain(words);
    // The cost of the month stands there once, and the page has one title only: its tab.
    expect(all('#budget').map((item) => item.textContent!.split('$2.46').length - 1)).toEqual([1]);
    expect(all('[role=tab]').map((item) => item.textContent)).toEqual(['Usage', 'Storage', 'Health']);
    // One use on one day says nothing about the end of a month.
    expect(all('#budget')[0]!.textContent).not.toContain('by month end');
    // The chart starts with the cost. Its days can be read as a list too, and a model without a price or a cost says so.
    expect(all('[aria-pressed=true]').map((item) => item.textContent)).toEqual(['Cost']);
    const today = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date());
    expect(all('.usage-columns button').at(-1)!.getAttribute('aria-label')).toContain(today);
    expect(all('.usage-columns button').at(-1)!.getAttribute('aria-label')).toContain('$2.46, 3 requests');
    expect(all('details')[0]!.textContent).toMatch(new RegExp(`^Show as a list.*${today}.*\\$2\\.46$`));
    const models = all('.usage-list li').map((item) => item.textContent);
    expect(models).toHaveLength(3);
    expect(models[0]).toContain('$2.46');
    expect(models[1]).toMatch(/free$/);
    // The server of a local model may be another computer, so the page doesn't say where it ran.
    expect(text()).not.toMatch(/on this (?:Mac|computer), free/);
    expect(models[2]).toMatch(/unknown/i);
    send(named('Errors: 1'), 'click');
    expect(seen.logs).toBe(1);
    // Under Details, with their names.
    const details = all('details').at(-1)!;
    const inside = details.textContent!;
    for (const words of ['Input tokens6,530', 'Output tokens1,204', '1 with models of your own, 2 in the cloud', 'Usually 4.4 s, 4.4 s when slow', 'Errors1', 'Tried again1', 'Records that had not changed1,510', 'Without a price1',
      'Tokens/s', 'All requests', 'Daily totals that are kept, in UTC days', 'counted in UTC', 'So far that is at least $2.46', 'after a week with use']) expect(inside).toContain(words);
    // People read the name of a model, and its id is still there.
    const rows = all('table', details)[0]!;
    expect(rows.querySelector('[title="gemma4:e4b-it-qat"]')!.textContent).not.toBe('gemma4:e4b-it-qat');
    // Export and the length of the steps, behind one button.
    const menu = named('Export and more')!;
    send(menu, 'pointerdown', { button: 0, ctrlKey: false, pointerType: 'mouse' });
    await eventually(() => Boolean(named('Export as JSON')));
    for (const item of ['Export as CSV', 'By day', 'By week', 'By month']) expect(named(item)).toBeTruthy();
    send(menu, 'keydown', { key: 'Escape' });
    // The usual periods, and own dates.
    send(named('Days shown: This month'), 'click');
    await eventually(() => all('[role=radio]').length === 5);
    expect(all('[role=radio]').map((item) => item.textContent)).toEqual(['Today', '7 days', '30 days', 'This month', 'Own dates']);
    // Every browser has this one, the page of a test does not.
    Object.assign((page as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement.prototype, { setCustomValidity() {} });
    send(named('Own dates'), 'click');
    await eventually(() => all('input[aria-label=From], input[aria-label=Until]').length === 2);
  }, 60_000);

  test('the limit is written in place, and the bar says how much of it is used', async () => {
    await open('budget', 20);
    const buttons = () => all('#budget form button').map((item) => item.getAttribute('aria-label') ?? item.textContent);
    expect(buttons()).toEqual(['Budget currency', 'Save', 'Cancel', 'Remove limit']);
    expect(all('#budget form input').map((item) => [item.getAttribute('aria-label'), item.getAttribute('value')])).toEqual([['Monthly budget', '20']]);
    send(named('Cancel'), 'click');
    await eventually(() => all('#budget form').length === 0);
    expect(all('#budget')[0]!.textContent).toContain('at least $2.46of $20');
    expect(all('#budget [role=progressbar]').map((item) => item.getAttribute('aria-valuetext'))).toEqual(['at least $2.46 of $20 this month']);
    // Other days say what the month came to as well.
    send(named('Days shown: This month'), 'click');
    await eventually(() => all('[role=radio]').length === 5);
    send(named('Today'), 'click');
    await eventually(() => text().includes('Estimated cost · Today'));
    expect(text()).toContain('at least $2.46 of $20 this month');
    send(named('Change limit'), 'click');
    await eventually(() => buttons().length === 4);
    // The settings window has marked the key as handled before the form hears of it. The form closes all the same.
    const escape = Object.assign(new page.Event('keydown', { bubbles: true, cancelable: true }), { key: 'Escape' }) as unknown as Event;
    escape.preventDefault();
    all('#budget form input')[0]!.dispatchEvent(escape);
    await eventually(() => all('#budget form').length === 0);
  }, 60_000);

  test('a request of unknown cost beside free ones never makes a sum of nothing', async () => {
    await open(undefined, undefined, 'usage', '3 requests', 0);
    expect(all('#budget strong').map((item) => item.textContent)).toEqual(['Cost unknown']);
    send(named('Cost'), 'click');
    await eventually(() => all('[aria-pressed=true]').some((item) => item.textContent === 'Cost'));
    expect(all('.usage-columns button').at(-1)!.getAttribute('aria-label')).toContain('Cost unknown, 3 requests');
    expect(all('details')[0]!.textContent).toMatch(/Cost unknown$/);
    expect(all('details').at(-1)!.textContent).toContain('What it came to so far is not known.');
    // The sums with that request in them. Elsewhere $0.00 is right: the foot of the chart, days without use, a model that cost nothing.
    for (const sum of [all('#budget')[0]!, all('.usage-columns button').at(-1)!, all('details')[0]!, all('.usage-list li').at(-1)!]) expect(sum.textContent).not.toMatch(/\$0(?!\.\d*[1-9])/);
  }, 60_000);
});

describe('storage and health', () => {
  test('storage has the sum, each kind, each dataset and the largest originals', async () => {
    await open('storage', undefined, 'storage', 'Storage over time');
    for (const words of ['Storage over time', 'By kind', 'Originals', 'Pictures, sound', 'Filled-in fields', 'Versions', 'Index', 'Largest originals', 'Nothing added yet.']) expect(text()).toContain(words);
    expect(text()).not.toMatch(/\d{4}-\d\d-\d\d/);
  }, 60_000);

  test('health has how much there is, what waits and what changed', async () => {
    await open('health', undefined, 'health', 'Links over time');
    for (const words of ['Records0', 'Originals: 0', 'Links: 0', 'Records over time', 'Links over time', 'Largest relevance gains', 'Largest relevance losses']) expect(text()).toContain(words);
  }, 60_000);
});

describe('an estimate for the end of the month', () => {
  const [start, end] = [Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 1)];
  const at = (day: number) => start + day * DAY;

  test('needs a week and five days with use', () => {
    expect(monthAhead({ start, end, now: at(20), first: at(-90), days: 5 })).toEqual({ times: 31 / 20, enough: true });
    expect(monthAhead({ start, end, now: at(20), first: at(-90), days: 4 }).enough).toBe(false);
    expect(monthAhead({ start, end, now: at(6), first: at(-90), days: 6 }).enough).toBe(false);
    // The month of the first use counts from that day: ten days cost 10, the seven to come cost 7 more.
    expect(monthAhead({ start, end, now: at(24), first: at(14), days: 9 })).toEqual({ times: 1.7, enough: true });
    // On the last moment nothing is to come.
    expect(monthAhead({ start, end, now: end, first: null, days: 31 }).times).toBe(1);
  });

  test('warns when the limit is nearly used up, or when a sound estimate reaches it', () => {
    expect(budgetAlert(20, 15.9, 90, false)).toBe(false);
    expect(budgetAlert(20, 16, 16, false)).toBe(true);
    expect(budgetAlert(20, 3, 20, true)).toBe(true);
    expect(budgetAlert(20, 3, 19.9, true)).toBe(false);
    expect(budgetAlert(null, 3, 90, true)).toBe(false);
    expect(budgetAlert(20, null, null, true)).toBe(false);
  });
});

describe('days on the calendar of the person', () => {
  const now = new Date(2026, 11, 24, 0, 30).getTime();
  const own = { start: '2026-12-03', end: '2026-12-09' };

  test('a period is whole local days', () => {
    const days = (id: Parameters<typeof periodOf>[0]) => { const { start, end, valid } = periodOf(id, own, now); return [start, end, valid]; };
    expect(days('today')).toEqual(['2026-12-24', '2026-12-24', true]);
    expect(days('last7')).toEqual(['2026-12-18', '2026-12-24', true]);
    expect(days('last30')).toEqual(['2026-11-25', '2026-12-24', true]);
    expect(days('month')).toEqual(['2026-12-01', '2026-12-24', true]);
    expect(days('own')).toEqual(['2026-12-03', '2026-12-09', true]);
    expect(periodOf('today', own, now).first).toBe(new Date(2026, 11, 24).getTime());
    expect(periodOf('own', { start: '2026-12-09', end: '2026-12-03' }, now).valid).toBe(false);
    // More than a year was never read, so it is not offered as if it were.
    expect(periodOf('own', { start: '2025-12-24', end: '2026-12-24' }, now)).toMatchObject({ valid: true, tooLong: false });
    expect(periodOf('own', { start: '2025-12-23', end: '2026-12-24' }, now)).toMatchObject({ valid: false, tooLong: true });
  });

  test('days, weeks and months are written in words', () => {
    expect([stepStart('2026-12-24', 'day'), stepStart('2026-12-24', 'week'), stepStart('2026-12-20', 'week'), stepStart('2026-12-24', 'month')]).toEqual(['2026-12-24', '2026-12-21', '2026-12-14', '2026-12-01']);
    expect([stepEnd('2026-12-21', 'week'), stepEnd('2026-02-01', 'month'), stepEnd('2026-12-01', 'month')]).toEqual(['2026-12-27', '2026-02-28', '2026-12-31']);
    expect(stepText('2026-12-22', 'day', 'en')).toBe('Tue, 22 Dec 2026');
    expect(stepText('2026-12-01', 'month', 'en')).toBe('December 2026');
    expect(stepText('2026-12-22', 'day', 'vi')).toMatch(/22/);
  });
});

test('UTC is named only under Details, and free means a model of one\'s own', () => {
  for (const words of [en, vi]) expect(Object.entries(words).filter(([key, value]) => key.startsWith('insights.') && value.includes('UTC')).map(([key]) => key).sort()).toEqual(['insights.dailyRollups', 'insights.limitMonth', 'insights.limitMonthUnknown']);
  expect(['ollama', 'lmstudio', 'builtin', 'google', 'openai'].map(isFree)).toEqual([true, true, true, false, false]);
});

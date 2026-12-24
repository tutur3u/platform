import { expect, test } from 'bun:test';
import type { ComponentType } from 'react';
import type { RecordTimeline as Timeline } from '../src/data/record-timeline-types';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import { browserPage, eventually, rest } from './browser-page';

interface Notice { id: string | number; title?: unknown; description?: unknown; action?: { label: string; onClick: () => void }; cancel?: { label: string; onClick: () => void } }
const contacts = DEFAULT_COLLECTIONS.find(({ id }) => id === 'default-contacts')!;
const [before, now] = [{ phone: 'Office [redacted]' }, { phone: '555 0100' }];
const mai = { id: 'mai', collectionId: contacts.id, data: now, createdAt: 1, updatedAt: 2 };
const step = { do: 'set', record: 'mai', version: 1, expect: 2 } as const;
/** What was put back, and only after a yes. */
let back: { path: string; body: unknown }[] = [];
const page = browserPage(async (url, init) => {
  const path = String(url).slice(String(url).indexOf('/api/'));
  if (path === '/api/records/mai/history') return Response.json({ versions: [{ id: 2, data: now, deleted: false }, { id: 1, data: before, deleted: false }] });
  if (path === '/api/records/mai/guidance/apply') return Response.json({ undo: step });
  if (init?.method !== 'POST' || !/\/(restore|undo)(\?hidden=yes)?$/.test(path)) return Response.json({ error: 'not_found' }, { status: 404 });
  const body = JSON.parse(String(init.body));
  // Going back to version 3 needs no question. Its Undo does.
  if (body.id === 3) return Response.json({ ...mai, undo: { id: 1, expect: 4 } });
  if (!path.endsWith('?hidden=yes')) return Response.json({ error: 'restore_hidden' }, { status: 409 });
  back.push({ path, body });
  return Response.json({ ...mai, undo: null });
});

const notices = async () => (await import('@tuturuuu/ui/sonner')).toast.getToasts() as Notice[];
/** A press on either button also closes the notice, as on the page. */
async function press(notice: Notice, button: 'action' | 'cancel') {
  notice[button]!.onClick();
  (await import('@tuturuuu/ui/sonner')).toast.dismiss(notice.id);
}
async function notice(title: string) {
  for (let tries = 0; tries < 200; tries++) {
    const found = (await notices()).find((each) => String(each.title).startsWith(title));
    if (found) return found;
    await rest(25);
  }
  throw new Error(`No notice: ${title}. There is: ${JSON.stringify(await notices())}`);
}
async function show(Part: ComponentType) {
  const [{ createRoot }, query, router, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/i18n'),
  ]);
  back = [];
  for (const each of await notices()) (await import('@tuturuuu/ui/sonner')).toast.dismiss(each.id);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = router.createRootRoute({ component: () => <Part /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  const click = async (name: string) => {
    const find = () => [...element.querySelectorAll('button')].find((each) => each.textContent === name);
    await eventually(() => Boolean(find()));
    find()!.click();
  };
  return { click, close: async () => { app.unmount(); await rest(); client.clear(); } };
}

const ASK = 'This older text was partly hidden';
const KEPT = 'Nothing was put back.';
/** Undo, no, and the notice is there again. Then Undo, yes. */
async function noThenYes(title: string, path: string, body: unknown) {
  expect((await notice(title)).description).toBeUndefined();
  for (let no = 0; no < 2; no++) {
    await press(await notice(title), 'action');
    await press(await notice(ASK), 'cancel');
    expect(await notice(title)).toMatchObject({ description: KEPT, action: { label: 'Undo' } });
    expect((await notices()).filter((each) => each.title === title || String(each.title).startsWith(ASK))).toHaveLength(1);
    expect(back).toEqual([]);
  }
  await press(await notice(title), 'action');
  await press(await notice(ASK), 'action');
  await eventually(() => back.length > 0);
  await rest();
  expect(back).toEqual([{ path: `${path}?hidden=yes`, body }]);
  expect((await notices()).some((each) => each.title === title)).toBe(false);
}

test('a saved edit offers Undo again after a no', async () => {
  const { useSaved } = await import('../src/ui/lib/undo-edit');
  const view = await show(function Part() {
    const saved = useSaved();
    return <button type="button" onClick={() => { saved(mai, before); }}>Save</button>;
  });
  try {
    await view.click('Save');
    await noThenYes('Saved', '/api/records/mai/history/restore', { id: 1, expect: 2 });
    // While it asks, a later save has its own message in that place, and keeps it.
    await view.click('Save');
    await press(await notice('Saved'), 'action');
    const question = await notice(ASK);
    await view.click('Save');
    await press(question, 'cancel');
    await notice(KEPT);
    expect((await notice('Saved')).description).toBeUndefined();
  } finally { await view.close(); }
}, 60_000);

test('what guidance did, and a skipped day, offer Undo again after a no', async () => {
  const { useGuidance, useRepeatDay } = await import('../src/ui/guidance-api');
  const view = await show(function Part() {
    const { apply } = useGuidance('mai');
    const day = useRepeatDay();
    return <><button type="button" onClick={() => apply({ do: 'review', key: 'phone' }, 'Phone filled in')}>Apply</button>
      <button type="button" onClick={() => day.mutate({ id: 'mai', at: '2026-01-05' })}>Skip</button></>;
  });
  try {
    await view.click('Apply');
    await noThenYes('Phone filled in', '/api/records/mai/guidance/undo', step);
    back = [];
    await view.click('Skip');
    await noThenYes('Skipped. The rest stays.', '/api/records/mai/guidance/undo', step);
  } finally { await view.close(); }
}, 60_000);

test('a restored version offers Undo again after a no', async () => {
  const { RecordTimeline } = await import('../src/ui/components/record-timeline');
  const collection = { ...contacts, count: 1, createdAt: 1, updatedAt: 1 };
  const pages: Timeline[] = [{
    entries: [{ type: 'version', id: 3, ts: 1, kind: 'changed', author: { who: 'user' }, changes: [], restoredFrom: null, source: null, lens: null, restores: ['phone'] }],
    next: null, latest: 3, names: {}, oldFields: [], sources: [],
  }];
  const view = await show(() => <RecordTimeline record={mai} collection={collection} pages={pages} onOpen={() => {}} onSource={() => {}} />);
  try {
    await view.click('Restore');
    await view.click('Restore this version');
    await noThenYes('Earlier version restored', '/api/records/mai/history/restore', { id: 1, expect: 4 });
  } finally { await view.close(); }
}, 60_000);

import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ErasePlan, EraseResult } from '../src/data/erase-types';
import type { NextStep } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

/** Stands for what must be gone. */
const WORD = 'zebrafinch';
const open: (() => void)[] = [];
afterEach(() => { for (const close of open.splice(0)) close(); });

function start(home = temporaryHome()) {
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const last = () => { app.close(); home.cleanup(); };
  open.push(last);
  const restart = () => { open.splice(open.indexOf(last), 1); app.close(); return start(home); };
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await dispatch(app.routes, new Request(`http://localhost${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    }));
    return (response instanceof Response ? await response.json() : response) as T;
  };
  const plan = (id: string) => call<ErasePlan>('GET', `/api/records/${id}/erase`);
  const erase = async (id: string) => call<EraseResult>('POST', `/api/records/${id}/erase`, { token: (await plan(id)).token, confirm: true });
  const refused = async (id: string, token: string) => {
    try { await call('POST', `/api/records/${id}/erase`, { token, confirm: true }); return 'worked'; } catch (error) { return (error as { code: string }).code; }
  };
  const note = async (title: string, body: string) => (await call<{ id: string }>('POST', '/api/collections/default-notes/records', { data: { title, body } })).id;
  /** Tables with a row that holds the text. */
  const tables = (text: string) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .filter(({ name }) => (app.db.query(`SELECT * FROM "${name}"`).all() as object[]).some((row) => JSON.stringify(row).includes(text))).map((row) => row.name);
  return { app, call, plan, erase, refused, note, tables, restart };
}

test('texts kept for undo go with the profile, and with a record they name', async () => {
  const lumen = start();
  const { app } = lumen;
  const kept = () => JSON.parse(app.store.getSetting('profile.fill.previous') ?? 'null');
  const goals = { before: 'Learn to sail', filled: 'Sail' };
  const id = await lumen.note(`Harbour ${WORD}`, '');
  app.store.setSetting('profile.fill.previous', JSON.stringify({ about: { before: `Owns Harbour ${WORD}`, filled: 'Owns a boat' }, focus: { before: 'Boats', filled: `Harbour ${WORD}` }, goals }));
  // A deletion that is refused forgets nothing.
  expect(await lumen.refused(id, 'f'.repeat(64))).toBe('erase_changed');
  expect(Object.keys(kept())).toEqual(['about', 'focus', 'goals']);
  await lumen.erase(id);
  expect(kept()).toEqual({ goals });
  expect(lumen.tables(WORD)).toEqual([]);
  await lumen.call('PUT', '/api/mind/profile/me', { name: 'Kim' });
  await lumen.erase('mind-profile-me');
  expect(kept()).toBeNull();
});

test('a draft for the profile never keeps words of a record that is gone, named as a source or not', async () => {
  const lumen = start();
  const { app, call } = lumen;
  app.store.setSetting('default.ask.provider', 'ollama');
  app.store.setSetting('default.ask.model', 'pretend:8b');
  let during = async () => {};
  // Uses both records and names only the one that stays.
  Object.assign(app.generation, { workspaceText: async ({ prompt }: { prompt: string }) => {
    const stays = prompt.split('\nRecords:\n')[1]!.split('\n').map((row) => JSON.parse(row) as { n: number; title: string }).find(({ title }) => title === 'Garden')!;
    await during();
    return { text: JSON.stringify({ items: [{ text: `Keeps a ${WORD} in the garden`, based_on: [stays.n] }] }), model: 'pretend:8b' };
  } });
  type State = { drafts: { text: string }[]; outcomes: { field: string; reason: string }[] };
  const fill = async () => {
    await call('POST', '/api/profile/fill/start', { fields: ['focus'], locale: 'en' });
    await app.profileFill.finished();
    return call<State>('GET', '/api/profile/fill');
  };
  await lumen.note('Garden', 'Plants and paths.');
  const erased = { drafts: [], outcomes: [{ field: 'focus', reason: 'erased' }] };
  // Finished, and not accepted yet.
  const first = await lumen.note('Bird', `A ${WORD}.`);
  expect((await fill()).drafts[0]!.text).toContain(WORD);
  await lumen.erase(first);
  expect(await call<State>('GET', '/api/profile/fill')).toMatchObject(erased);
  // Still being written.
  const second = await lumen.note('Bird', `A ${WORD}.`);
  during = async () => { await lumen.erase(second); };
  expect(await fill()).toMatchObject(erased);
  during = async () => {};
  expect((await fill()).drafts).toHaveLength(1);
});

test('a window that still shows a draft from before a deletion cannot save it, and a restart takes no edited text', async () => {
  let lumen = start();
  type Shown = { field: string; text: string; before: string; at: number };
  const refused = async (work: Promise<unknown>) => { try { await work; return 'worked'; } catch (error) { return (error as { code: string }).code; } };
  const accept = ({ field, text, before, at }: Shown, more: object = {}) => refused(lumen.call('POST', '/api/profile/fill/accept', { items: [{ field, text, before, at, ...more }] }));
  const fill = async (field = 'focus') => {
    await lumen.call('POST', '/api/profile/fill/start', { fields: [field], locale: 'en' });
    await lumen.app.profileFill.finished();
    return (await lumen.call<{ drafts: Shown[] }>('GET', '/api/profile/fill')).drafts.find((item) => item.field === field)!;
  };
  const model = (text: string) => {
    lumen.app.store.setSetting('default.ask.provider', 'ollama');
    lumen.app.store.setSetting('default.ask.model', 'pretend:8b');
    Object.assign(lumen.app.generation, { workspaceText: async () => ({ text: JSON.stringify({ items: [{ text, based_on: [1] }] }), model: 'pretend:8b' }) });
  };
  model(`Keeps a ${WORD}`);
  const bird = await lumen.note('Bird', `A ${WORD}.`);
  const shown = await fill();
  await lumen.erase(bird);
  expect(await accept(shown)).toBe('profile_changed');
  expect(await accept(shown, { at: undefined })).toBe('profile_changed');
  // Also once the other window has read the notice away, or has a newer draft.
  await lumen.call('POST', '/api/profile/fill/skip', { fields: ['focus'] });
  expect(await accept(shown)).toBe('profile_changed');
  model('Plants a garden');
  await lumen.note('Garden', 'Plants and paths.');
  await Bun.sleep(2);
  const newer = await fill();
  expect(await accept(shown)).toBe('profile_changed');
  expect(lumen.tables(WORD)).toEqual([]);
  expect(await accept(newer, { text: 'Plants a garden, slowly' })).toBe('worked');
  // Read from the data without a model. It goes only when the record it rests on does.
  const place = (await lumen.call<{ id: string }>('POST', '/api/profile/organizations', { name: 'Kite Trust' })).id;
  await lumen.call('PUT', `/api/profile/organizations/${place}`, { my_role: `Head of ${WORD}` });
  await lumen.call('PUT', '/api/mind/identity', { record: lumen.app.store.createRecords('default-contacts', [{ name: 'Kim Le' }])[0]!.id });
  const [role, name] = [await fill('role'), await fill('name')];
  expect(role.text).toContain(WORD);
  await lumen.erase(place);
  expect(await accept(role)).toBe('profile_changed');
  expect(await accept(name)).toBe('worked');
  expect(lumen.tables(WORD)).toEqual([]);

  // Drafts are kept in memory only. After a restart there is none, and what the person made of one is still saved.
  lumen = lumen.restart();
  const mine = { text: 'My own words', before: 'Plants a garden, slowly' };
  expect(await accept(newer, mine)).toBe('worked');
  expect(lumen.app.mind.profiles.get('me').focus).toBe('My own words');
  // Unless something was deleted for good since, as its words may be in there.
  await lumen.erase(await lumen.note('Bird', ''));
  expect(await accept(newer, { text: 'Bird', before: 'My own words' })).toBe('profile_changed');
});

test('an organization takes along its texts kept for undo and its dismissed goals, and a record the answers that name it', async () => {
  const lumen = start();
  const { app, call } = lumen;
  const read = (key: string) => JSON.parse(app.store.getSetting(key) ?? 'null');
  const goals = { before: 'Learn to sail', filled: 'Sail' };
  const make = async (name: string) => (await call<{ id: string }>('POST', '/api/profile/organizations', { name })).id;
  const [gone, stays] = [await make('Fernlight Studio'), await make('Kite Trust')];
  await call('PUT', `/api/profile/organizations/${gone}`, { goals: `Open the ${WORD} showroom` });
  const step = (await call<NextStep[]>('GET', '/api/mind/steps')).find(({ kind }) => kind === 'goal')!;
  await call('POST', '/api/mind/steps', { key: step.key });
  app.store.setSetting('profile.fill.previous.organizations', JSON.stringify({ [gone]: { about: { before: `Sells ${WORD}`, filled: 'Sells lamps' } }, [stays]: { goals } }));
  app.store.setSetting('profile.organizations.answered', JSON.stringify([{ name: 'Harbor Trams', answer: 'no' }, { name: 'Lighthouse', answer: 'partner' }]));
  expect(lumen.tables(WORD)).toContain('meta');
  await lumen.erase(gone);
  expect(lumen.tables(WORD)).toEqual([]);
  expect(read('profile.fill.previous.organizations')).toEqual({ [stays]: { goals } });
  await lumen.erase(await lumen.note('Harbor Trams', ''));
  expect(read('profile.organizations.answered')).toEqual([{ name: 'Lighthouse', answer: 'partner' }]);
});

test('every name an organization ever went by is forgotten, and its id leaves what was chosen', async () => {
  const lumen = start();
  const { app, call } = lumen;
  const read = (key: string) => JSON.parse(app.store.getSetting(key) ?? 'null');
  const path = '/api/profile/organizations';
  const make = async (name: string) => (await call<{ id: string }>('POST', path, { name })).id;
  const [gone, stays, third] = [await make('Fernlight Studio'), await make('Kite Trust'), await make('Harbor Trams')];
  // One is written as a list item and one as a link. All but one were taken out again since.
  await call('PUT', `${path}/${gone}`, { other_names: `- FLS\n${WORD} works; [[Lampyard]]; **Lamp** <b>Hall</b>` });
  await call('PUT', `${path}/${gone}`, { other_names: '- FLS' });
  await call('PUT', `${path}/chosen`, { primary: gone, project: gone });
  for (const key of [gone, stays]) await call('POST', '/api/profile/fill/leave', { key, out: true });
  const goals = { before: 'Learn to sail', filled: 'Sail' };
  app.store.setSetting('profile.fill.previous', JSON.stringify({ about: { before: `Runs the ${WORD} works`, filled: 'Runs a shop' }, focus: { before: 'Lamps for FLS', filled: 'Lamps' }, role: { before: 'Runs **Lamp** <b>Hall</b> now', filled: 'x' }, people: { before: 'Ana at Lamp Hall', filled: 'Ana' }, goals }));
  app.store.setSetting('profile.organizations.answered', JSON.stringify([{ name: 'Lampyard', answer: 'no' }, { name: 'Lighthouse', answer: 'partner' }]));
  // The title on the page is still its own name.
  expect((await lumen.plan(gone)).title).toBe('Fernlight Studio');
  // Refused, so the choice stays.
  expect(await lumen.refused(gone, 'f'.repeat(64))).toBe('erase_changed');
  expect(read('profile.organizations')).toEqual({ primary: gone, project: gone });
  await lumen.erase(gone);
  expect(read('profile.fill.previous')).toEqual({ goals });
  expect(read('profile.fill').sources).toEqual([stays]);
  expect(read('profile.organizations.answered')).toEqual([{ name: 'Lighthouse', answer: 'partner' }]);
  for (const text of [WORD, 'Lampyard']) expect(lumen.tables(text)).toEqual([]);
  // The activity log keeps that a record was deleted, by its random id.
  expect(lumen.tables(gone)).toEqual(['audit_events']);
  // The project does not turn to another organization on its own.
  type List = { primary: string | null; project: string; current: string | null; gone?: boolean };
  expect(await call<List>('GET', path)).toMatchObject({ primary: null, project: 'none', current: null, gone: true });
  await call('PUT', `${path}/chosen`, { primary: stays, project: 'primary' });
  await lumen.erase(third);
  expect(read('profile.organizations')).toEqual({ primary: stays, project: 'primary' });
});

test('an organization that was moved to another dataset leaves nothing of the original or of the names either one had', async () => {
  const lumen = start();
  const { app, call } = lumen;
  const read = (key: string) => JSON.parse(app.store.getSetting(key) ?? 'null');
  const path = '/api/profile/organizations';
  const make = async (name: string) => (await call<{ id: string }>('POST', path, { name })).id;
  const [old, stays] = [await make('Fernlight Studio'), await make('Kite Trust')];
  await call('PUT', `${path}/${old}`, { other_names: `Lampyard\n${WORD} works`, goals: `Open the ${WORD} showroom` });
  const step = (await call<NextStep[]>('GET', '/api/mind/steps')).find(({ kind }) => kind === 'goal')!;
  await call('POST', '/api/mind/steps', { key: step.key });
  await call('PUT', `${path}/chosen`, { primary: old, project: old });
  const { records: [now] } = await call<{ records: { id: string }[] }>('POST', '/api/collections/default-contacts/convert', { ids: [old], move: true, mapping: { name: 'name' } });
  const moved = now!.id;
  await call('PUT', `/api/records/${moved}`, { data: { name: 'Brightmoor' } });
  for (const key of [old, moved, stays]) await call('POST', '/api/profile/fill/leave', { key, out: true });
  const goals = { before: 'Learn to sail', filled: 'Sail' };
  const names = ['Fernlight Studio', 'Lampyard', `${WORD} works`, 'Brightmoor'];
  const keep = (texts: string[]) => {
    app.store.setSetting('profile.fill.previous', JSON.stringify({ ...Object.fromEntries(texts.map((name, index) => [['name', 'role', 'about', 'focus'][index], { before: `Runs ${name} now`, filled: 'x' }])), goals }));
    app.store.setSetting('profile.organizations.answered', JSON.stringify([...texts.map((name) => ({ name, answer: 'no' })), { name: 'Lighthouse', answer: 'partner' }]));
  };
  keep(names);
  // Named by nothing but the id of the original.
  app.store.setSetting('profile.fill.previous.organizations', JSON.stringify({ [old]: { about: { before: `Sells ${WORD}`, filled: 'Sells lamps' } }, [stays]: { goals } }));
  expect((await lumen.plan(moved)).title).toBe('Brightmoor');
  await lumen.erase(moved);
  expect(read('profile.fill.previous')).toEqual({ goals });
  expect(read('profile.fill.previous.organizations')).toEqual({ [stays]: { goals } });
  expect(read('profile.organizations.answered')).toEqual([{ name: 'Lighthouse', answer: 'partner' }]);
  expect(read('profile.organizations')).toEqual({ primary: null, project: 'deleted' });
  expect(read('profile.fill').sources).toEqual([stays]);
  for (const text of [WORD, ...names]) expect(lumen.tables(text)).toEqual([]);
  for (const id of [old, moved]) expect(lumen.tables(id)).toEqual(['audit_events']);
});

test('damaged texts kept for undo do not stop a deletion, and go', async () => {
  const lumen = start();
  const keys = ['profile.fill.previous', 'profile.fill.previous.organizations', 'profile.organizations', 'profile.organizations.answered'];
  for (const damaged of ['{oops', '{"about":7}']) {
    const id = await lumen.note('Any note', '');
    for (const key of keys) lumen.app.store.setSetting(key, damaged);
    lumen.app.store.setSetting('profile.fill', '{oops');
    expect(await lumen.erase(id)).toMatchObject({ ok: true });
    expect(lumen.app.db.query('SELECT 1 FROM records WHERE id = ?').get(id)).toBeNull();
    // Without it, Lumen would read what the person left out.
    expect(lumen.app.store.getSetting('profile.fill')).toBe('{oops');
    if (damaged === '{oops') expect(keys.map((key) => lumen.app.store.getSetting(key))).toEqual([null, null, null, null]);
  }
});

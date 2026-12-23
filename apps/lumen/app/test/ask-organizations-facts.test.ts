// Facts and changes of records, when a question can be about several organizations.
import { afterEach, expect, test } from 'bun:test';
import { trackActivity } from '../src/chat/activity';
import { Facts } from '../src/facts/service';
import { askContext } from '../src/generate/ask-context';
import { NOTHING_RULE, ORGANIZATION_RULE, organizationLens } from '../src/profile/lens';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Someone invented with two organizations, one of which has two names. */
function workspace() {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  const { organizations } = app.mind.profiles;
  const studio = organizations.create({ name: 'Fernlight Studio' }).id;
  const trust = organizations.create({ name: 'Quỹ Cánh Diều', other_names: 'Kite Trust' }).id;
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const projects = app.store.createCollection({ name: 'Projects', fields: [text('title', 'Title'), text('client', 'Client'), text('state', 'State')] }).id;
  const facts = new Facts(app.store);
  /** A note that only a link gives to an organization. */
  const note = async (title: string, organization: string) => {
    const { id } = app.store.createRecords('default-notes', [{ title, body: 'Twelve boxes.' }], 'user')[0]!;
    await dispatch(app.routes, new Request('http://localhost/api/relationships', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: id, targetId: organization, label: '' }) }));
    return id;
  };
  const ask = async (question: string, extra = {}) => {
    const trace = trackActivity('standard', () => {});
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, locale: 'en', trace, ...extra });
    const { messages } = fake.state.chats.at(-1)!;
    const prompt = messages.at(-1).content as string;
    return { prompt, activity: trace.activity, line: (title: string) => prompt.split('\n').find((line) => line.startsWith('[') && (line.includes(`"title":"${title}"`) || line.includes(`"Tiêu đề":"${title}"`))) };
  };
  return { app, ask, note, facts, projects, studio, trust };
}

test('what changed at an organization the question leaves out is not read, not counted for the model, and named under the answer', async () => {
  const { app, ask, projects, studio } = workspace();
  const made = app.store.createRecords(projects, [...Array.from({ length: 3 }, (_, n) => ({ title: `Kite ${n}`, client: 'Kite Trust' })),
    ...Array.from({ length: 30 }, (_, n) => ({ title: `Lamp ${n}`, client: 'Fernlight Studio' }))], 'user');
  for (const { id, data } of made) app.store.updateRecord(id, { ...data, state: 'done' });
  const { prompt, activity, line } = await ask('What changed at Kite Trust this week?');
  // The newest changes are all of the other one. They take no places.
  for (const n of [0, 1, 2]) expect(line(`Kite ${n}`)).toContain(' changes [');
  expect(prompt).not.toMatch(/Lamp|Fernlight/);
  expect(prompt).not.toContain('are not shown:');
  expect(activity.steps.some(({ kind }) => kind === 'left')).toBe(false);
  expect(activity.leftOut?.organizations).toEqual([studio]);
  expect((await ask('What changed this week?')).prompt).toMatch(/Lamp \d+.* changes \[/);
});

test('a fact that holds now can say whose a record is, and then there is no mark beside it', async () => {
  const { ask, note, facts, trust } = workspace();
  const id = await note('Storeroom plan', trust);
  const before = await ask('What is the storeroom plan?');
  expect(before.line('Storeroom plan')).toContain(' (about "Quỹ Cánh Diều")');
  expect(before.prompt).toContain(ORGANIZATION_RULE);
  facts.add(id, { label: 'Paid by', value: 'Kite Trust' });
  const after = await ask('What is the storeroom plan?');
  expect(after.line('Storeroom plan')).toContain('"value":"Kite Trust"');
  // The rule goes with the last mark.
  expect(JSON.stringify(after)).not.toMatch(/\(about |marked \\"about/);
});

test('the words of the facts follow the language of the question, and a fact nobody decided counts as one that holds', async () => {
  const { ask, note, facts, trust } = workspace();
  const id = await note('Storeroom plan', trust);
  facts.add(id, { label: 'Paid by', value: 'Kite Trust' });
  const known = await ask('Kế hoạch của phòng kho là gì, và ai đã trả tiền cho Storeroom plan?');
  expect(known.line('Storeroom plan')).toContain('"state":"hiện đang đúng"');
  expect(known.prompt).not.toContain('(about ');
  facts.add(id, { label: 'Paid by', value: 'The city' });
  const open = await ask('What is the storeroom plan?');
  expect(open.line('Storeroom plan')!.split('"state":"not settled"')).toHaveLength(3);
  expect(open.prompt).toContain('Several values, not settled: "Paid by" of [');
  expect(open.prompt).not.toContain('(about ');
});

test('a fact that does not fit cannot say whose a record is, so the mark stays', () => {
  const { app, note, facts, trust } = workspace();
  return note('Storeroom plan', trust).then((id) => {
    facts.add(id, { label: 'Paid by', value: 'Kite Trust' });
    const lens = organizationLens(app.store, 'What is the storeroom plan?');
    const read = (most: number) => askContext(app.store, [app.store.getRecord(id)], undefined, false, undefined, { most, size: (line) => line.length }, undefined, lens);
    const whole = read(10_000);
    expect(whole.lines[0]).not.toContain('(about ');
    const tight = read(whole.lines[0]!.indexOf(' facts [') + 40);
    expect(tight.lines[0]).toContain('(about "Quỹ Cánh Diều")');
    expect(tight.missing).toEqual({ all: [1], some: [] });
  });
});

test('a fact that is over, or not true yet, or names someone else too, leaves the mark', async () => {
  const { ask, note, facts, trust } = workspace();
  facts.add(await note('Shelf plan', trust), { label: 'Paid by', value: 'Kite Trust', from: '2099-01-01' });
  const old = await note('Attic plan', trust);
  const [paid] = facts.add(old, { label: 'Paid by', value: 'Kite Trust' }).facts;
  facts.act(paid!.id, { action: 'end', seen: paid!.updatedAt });
  const both = await note('Cellar plan', trust);
  facts.add(both, { label: 'Paid by', value: 'Kite Trust' });
  facts.add(both, { label: 'Lent to', value: 'Fernlight Studio' });
  const { prompt, line } = await ask('What are the shelf plan, the attic plan and the cellar plan?');
  expect(line('Shelf plan')).toContain('not true yet');
  expect(line('Attic plan')).toContain('no longer true');
  for (const title of ['Shelf plan', 'Attic plan', 'Cellar plan']) expect(line(title)).toMatch(/\(about "Quỹ Cánh Diều"\).* facts \[/);
  expect(prompt).toContain(ORGANIZATION_RULE);
});

test('a record of another organization is read when one of its facts names the one asked about. Otherwise its facts stay out too', async () => {
  const { ask, note, facts, studio } = workspace();
  const id = await note('Lamp loan', studio);
  facts.add(id, { label: 'Colour', value: 'Copper red' });
  const out = await ask('What does Kite Trust plan?');
  expect(out.prompt).not.toMatch(/Lamp loan|Copper red|Fernlight/);
  expect(out.prompt).toContain(NOTHING_RULE);
  facts.add(id, { label: 'Lent to', value: 'Kite Trust' });
  const read = await ask('What does Kite Trust plan?');
  expect(read.line('Lamp loan')).toMatch(/\(about "Fernlight Studio"\).*"value":"Kite Trust"/);
  // Only the other organization's own record is still left out.
  expect([out, read].map(({ activity }) => activity.leftOut?.organizations)).toEqual([[studio], [studio]]);
});

test('facts of a picked record bring in no organization that was not picked', async () => {
  const { app, ask, note, facts, trust } = workspace();
  const id = await note('Storeroom plan', trust);
  facts.add(id, { label: 'Colour', value: 'Copper red' });
  facts.add(trust, { label: 'Office', value: 'Harbour street' });
  const { prompt, line } = await ask('What is the storeroom plan?', { recordIds: [id] });
  expect(line('Storeroom plan')).toContain('"value":"Copper red"');
  expect(prompt).not.toMatch(/Cánh Diều|Kite Trust|Harbour street|\(about /);
  expect((await ask('What is the storeroom plan?', { recordIds: [id, trust] })).prompt).toMatch(/\(about "Quỹ Cánh Diều"\).*Copper red[\s\S]*Harbour street/);
  expect(app.db.query('SELECT count(*) AS n FROM facts').get()).toEqual({ n: 2 });
});

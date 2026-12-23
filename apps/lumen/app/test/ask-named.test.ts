import { afterEach, describe, expect, test } from 'bun:test';
import { trackActivity } from '../src/chat/activity';
import { Facts } from '../src/facts/service';
import { namedBy } from '../src/retrieval/context';
import { chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Two older records and many that changed today, for a model with little room. */
function workspace(loaded: number, method: string, many: number, size = 30) {
  const fake = fakeStudio({ loaded, answer: () => sse(chunk({ role: 'assistant', content: 'Yes [1].' }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  const app = openWith(fake.fetcher, cleanup);
  app.store.setSetting('retrieval.method', method);
  const { id } = app.store.createCollection({ name: 'Places', fields: [{ key: 'title', label: 'Title', type: 'text' },
    { key: 'venue', label: 'Venue', type: 'text' }, { key: 'body', label: 'Body', type: 'longtext' }] });
  const [pier, hall] = app.store.createRecords(id, [
    { title: 'Juniper Pier', venue: 'x', body: `The warden is Oskar Brandt. ${'Boats are moored there and the gate shuts at nine. '.repeat(size)}` },
    { title: 'Harbour Hall', venue: 'x', body: `The keeper is Lena Ortiz. ${'Chairs are stacked there and the lamp goes out at ten. '.repeat(size)}` },
  ]);
  const errands = app.store.createRecords(id, Array.from({ length: many }, (_, n) => ({ title: `Errand ${n}`, body: `Errand ${n}. ${'Rice, tea and soap were bought and put away. '.repeat(size)}` })));
  for (const errand of errands) app.store.updateRecord(errand.id, { ...errand.data, venue: 'shop' });
  const ask = async (question: string) => {
    const trace = trackActivity('standard', () => {});
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, trace });
    return { sent: JSON.stringify(fake.state.chats.at(-1)!.messages), left: trace.activity.steps.find((step) => step.kind === 'left')?.count ?? 0,
      records: trace.activity.steps.find((step) => step.kind === 'context')?.count ?? 0,
      facts: trace.activity.steps.find((step) => step.kind === 'facts')?.count ?? 0 };
  };
  return { app, ask, pier: pier!, hall: hall! };
}

describe('a record the question names is never lost to what changed lately', () => {
  for (const loaded of [4_096, 8_192]) for (const method of ['classic', 'hybrid']) {
    test(`${method}, ${loaded} tokens`, async () => {
      for (const many of [6, 25]) {
        const { ask } = workspace(loaded, method, many);
        for (const question of ['Who is the new warden of Juniper Pier this year?', 'What changed on Juniper Pier this week?', 'Tuần này ở Juniper Pier có gì mới?']) {
          const { sent, left } = await ask(question);
          expect(sent).toContain('Oskar Brandt');
          // What did not fit is told to the person and to the model. Six short changes do fit in the larger one.
          if (loaded === 4_096 || many === 25) expect(left).toBeGreaterThan(0);
          if (left) expect(sent).toContain(`are not shown: ${left}.`);
          else expect(sent).not.toContain('are not shown:');
        }
      }
    });

    test(`${method}, ${loaded} tokens, two names, and the first has many facts and changes`, async () => {
      const { app, ask, pier } = workspace(loaded, method, 12, 16);
      const facts = new Facts(app.store);
      for (let n = 0; n < 12; n += 1) facts.add(pier.id, { label: `Detail ${n}`, value: 'A long remark about the planks. '.repeat(12) });
      for (let n = 0; n < 6; n += 1) app.store.updateRecord(pier.id, { ...app.store.getRecord(pier.id).data, venue: `Quay ${n} ${'by the water '.repeat(10)}` });
      const { sent } = await ask('What changed on Juniper Pier and at Harbour Hall today?');
      expect(sent).toContain('Oskar Brandt');
      expect(sent).toContain('Lena Ortiz');
    });
  }

  test('with enough room nothing is left out, and what changed still comes along', async () => {
    const { ask } = workspace(32_768, 'hybrid', 4, 2);
    const { sent, left } = await ask('What changed on Juniper Pier this week?');
    expect(sent).toMatch(/Errand 0.* changes \[/);
    expect(left).toBe(0);
    expect(sent).not.toContain('are not shown:');
  });

  test('facts that do not fit are told to the person and to the model, also when hardly anything fits', async () => {
    for (const loaded of [4_096, 8_192, 32_768]) {
      const { app, ask, pier } = workspace(loaded, 'hybrid', 12, 1);
      const facts = new Facts(app.store);
      for (const { id } of app.store.listRecords(pier.collectionId, { limit: 50 }).records) {
        for (let n = 0; n < (loaded === 32_768 ? 1 : 8); n += 1) facts.add(id, { label: `Detail ${n}`, value: 'A remark about the planks. '.repeat(20) });
      }
      const { sent, records, facts: missing } = await ask('Which errand was about rice, tea and soap?');
      if (loaded === 32_768) expect([missing, sent.includes('Not all facts fit here')]).toEqual([0, false]);
      else {
        // `context` counts the records that were read. Every one of them has eight facts.
        expect([loaded, records, missing > 0, sent.split('\\"fact\\":').length - 1 < records * 8]).toEqual([loaded, records, true, true]);
        // Right before the question, where a small model still follows it.
        expect(sent).toMatch(/Not all facts fit here\. Left out: [^\n]*?\[\d+(-\d+)?\][^\n]*\\n\\nQuestion: /);
      }
    }
  });

  test('changed records beyond the 20 that go along are counted too', async () => {
    const { ask } = workspace(32_768, 'hybrid', 30, 1);
    const { sent, left } = await ask('What changed this week?');
    expect(left).toBeGreaterThan(0);
    expect(sent).toContain(`not shown: ${left}.`);
  });
});

test('a name counts as whole words, in any case and without accents, and one record stands for each', () => {
  const named = (question: string, ...titles: string[]) => namedBy(question, titles.map((title, n) => ({ id: String(n), title })), ({ title }) => title).map(({ title }) => title);
  expect(named('What is new at JUNIPER pier?', 'Juniper Pier', 'Juniper', 'Pie', 'juniper pier')).toEqual(['Juniper Pier']);
  expect(named('Juniper or Juniper Pier?', 'Juniper', 'Juniper Pier')).toEqual(['Juniper Pier', 'Juniper']);
  expect(named('Cho xem Da Nang và Harbour Hall', 'Harbour Hall', 'Đà Nẵng', '')).toEqual(['Harbour Hall', 'Đà Nẵng']);
});

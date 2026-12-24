import { afterEach, expect, test } from 'bun:test';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

for (const method of ['classic', 'hybrid']) {
  test(`${method}: a linked record that was not chosen reaches no request`, async () => {
    const studio = fakeStudio({ loaded: 32_768 });
    const sent: string[] = [];
    const app = openWith((input, init) => { sent.push(String(init?.body ?? '')); return studio.fetcher(input, init); }, cleanup);
    app.store.setSetting('retrieval.method', method);
    const call = (path: string, body: object) => dispatch(app.routes, new Request(`http://localhost${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
    const text = [{ key: 'title', label: 'Title', type: 'text' as const }, { key: 'body', label: 'Body', type: 'longtext' as const }];
    const people = app.store.createCollection({ name: 'People', fields: text });
    const plans = app.store.createCollection({ name: 'Plans', fields: [...text, { key: 'person', label: 'Person', type: 'relation' as const, target: people.id }] });
    const [, related, joined] = app.store.createRecords(people.id, [
      { title: 'Ada Sample', body: 'unchosen-by-name' }, { title: 'Ben Sample', body: 'unchosen-by-field' }, { title: 'Cleo Sample', body: 'unchosen-by-link' },
    ]);
    const [chosen] = app.store.createRecords(plans.id, [{ title: 'Harbour plan', body: 'Ask [[Ada Sample]] about the harbour.', person: related!.id }]);
    app.store.createRecords(plans.id, [{ title: 'Later plan', body: 'unchosen-incoming, after [[Harbour plan]]' }]);
    await call('/api/relationships', { sourceId: chosen!.id, targetId: joined!.id, label: 'with' });
    expect(app.store.links.neighbours([chosen!.id])).toHaveLength(4);

    const ask = async (recordIds?: string[]) => {
      sent.length = 0;
      await call(`/api/collections/${plans.id}/ask`, { provider: 'lmstudio', model: MODEL, question: 'What is the harbour plan?', recordIds });
      return sent.join('\n');
    };
    const only = await ask([chosen!.id]);
    expect(only).toContain('about the harbour');
    expect(only).not.toContain('unchosen');
    // Two chosen records bring each other, and still nobody else.
    const two = await ask([chosen!.id, app.store.listRecords(plans.id).records.find(({ id }) => id !== chosen!.id)!.id]);
    expect(two).toContain('unchosen-incoming');
    expect(two).not.toContain('unchosen-by');
    // A question about the whole dataset stays in it: its other records can come along, and nothing of the people they link to.
    const whole = await ask();
    expect(whole).toContain('unchosen-incoming');
    expect(whole).not.toMatch(/unchosen-by|Ada Sample|Ben Sample|Cleo Sample/);
  });
}

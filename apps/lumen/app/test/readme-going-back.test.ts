// The README's command for going back a version, run on a real database, clears what quotes records and nothing else.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ChatStore } from '../src/chat/store';
import { ModelCatalog } from '../src/model-catalog/service';
import { QUESTIONS } from '../src/questions/behind';
import { UsageStore } from '../src/usage/service';
import { memoryKeychain, temporaryHome } from './helpers';

test('the command for going back a version clears what an earlier one would leave behind, and the answers and saved plans stay', () => {
  const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8');
  const sql = /^sqlite3 ~\/\.lumen\/lumen\.db "(.+)"$/m.exec(readme)?.[1] ?? '';
  // The shell must pass it on unchanged.
  expect(sql.replace(/\$\.(?:thinking|opening|ask|answers|web\.searches|web\.pages|web|steps)/g, '')).not.toMatch(/[$`\\"!]/);
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(home)));
    const { id } = chats.create({ scope: { kind: 'all' } });
    const turn = { provider: 'ollama', model: 'small', sources: [] };
    chats.append(id, { ...turn, question: 'One?', answer: 'Yes', activity: { mode: 'summary', steps: [], summary: 'Short', opening: 'About the zebrafinch', thinking: { text: 'zebrafinch', kind: 'full', ms: 5 },
      ask: { questions: [{ question: 'Which zebrafinch?' }] }, answers: [{ text: 'The zebrafinch' }] } as never });
    chats.append(id, { ...turn, question: 'Two?', answer: 'No' });
    // One from the web keeps what an earlier version has to know of it, here that it is not sent again.
    chats.append(id, { ...turn, question: 'Three?', answer: 'Found [W1]', activity: { mode: 'summary', steps: [{ kind: 'search', elapsedMs: 1, lookup: { kind: 'search', web: true, words: 'zebrafinch lanterns' } }], summary: 'Looked', unread: true,
      web: { searches: [{ words: 'zebrafinch lanterns' }], pages: [{ number: 1, title: 'The zebrafinch', address: 'https://lamp-press.com/zebrafinch', at: 1 }] } } as never });
    app.store.setSetting(QUESTIONS, JSON.stringify({ items: [{ text: 'Where is the zebrafinch?' }] }));
    app.store.setSetting('mind.other', 'stays');
    app.store.setSetting('mind.ai.reading', JSON.stringify({ ahead: {}, draft: { ts: 1, text: 'The zebrafinch moved' } }));
    const [first] = chats.turns(id);
    for (const [key, status] of [['plan:card', 'open'], ['plan:setup', 'skipped'], ['plan:card', 'accepted'], ['change:1', 'open']]) app.db.query(`INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, created_at, updated_at)
      VALUES (?, ?, ?, 'marker', ?, ?, 'model', ?, 1, 1)`).run(`${key} ${status}`, id, first!.id, `${key}${status === 'accepted' ? ':saved' : ''}`, JSON.stringify({ steps: [{ do: 'add', data: { title: status === 'accepted' ? 'Kept' : 'zebrafinch' } }] }), status!);
    app.db.exec(sql);
    expect(app.db.query('SELECT id FROM learning_items ORDER BY id').all()).toEqual([{ id: 'change:1 open' }, { id: 'plan:card accepted' }]);
    expect(app.store.getSetting('mind.ai.reading')).toBeNull();
    expect([QUESTIONS, 'mind.other'].map((key) => app.store.getSetting(key))).toEqual([null, 'stays']);
    expect(chats.turns(id).map(({ answer, activity }) => [answer, activity])).toEqual([['Yes', { mode: 'summary', steps: [], summary: 'Short' }], ['No', undefined],
      ['Found [W1]', { mode: 'summary', steps: [], summary: 'Looked', unread: true, web: { searches: [], pages: [] } }]]);
    expect(JSON.stringify(app.db.query('SELECT * FROM chat_turns').all())).not.toContain('zebrafinch');
  } finally {
    app.close();
    cleanup();
  }
});

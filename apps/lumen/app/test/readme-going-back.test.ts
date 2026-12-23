// The README's command for going back a version, run on a real database, clears the kept thinking and nothing else.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { ChatStore } from '../src/chat/store';
import { ModelCatalog } from '../src/model-catalog/service';
import { UsageStore } from '../src/usage/service';
import { memoryKeychain, temporaryHome } from './helpers';

test('the command for going back a version clears kept thinking, and the answers stay', () => {
  const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8');
  const sql = /^sqlite3 ~\/\.lumen\/lumen\.db "(.+)"$/m.exec(readme)?.[1] ?? '';
  // The shell must pass it on unchanged.
  expect(sql.replaceAll('$.thinking', '')).not.toMatch(/[$`\\"!]/);
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(home)));
    const { id } = chats.create({ scope: { kind: 'all' } });
    const turn = { provider: 'ollama', model: 'small', sources: [] };
    chats.append(id, { ...turn, question: 'One?', answer: 'Yes', activity: { mode: 'summary', steps: [], summary: 'Short', thinking: { text: 'zebrafinch', kind: 'full', ms: 5 } } });
    chats.append(id, { ...turn, question: 'Two?', answer: 'No' });
    app.db.exec(sql);
    expect(chats.turns(id).map(({ answer, activity }) => [answer, activity])).toEqual([['Yes', { mode: 'summary', steps: [], summary: 'Short' }], ['No', undefined]]);
    expect(JSON.stringify(app.db.query('SELECT * FROM chat_turns').all())).not.toContain('zebrafinch');
  } finally {
    app.close();
    cleanup();
  }
});

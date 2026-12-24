import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { closeAll, type Lumen, note, start } from './erase-setup';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const WORD = 'zebrafinch';
afterEach(closeAll);

describe('recordings of chats that go with a record', () => {
  /** A recording as a finished dictation leaves it, sent in this chat. */
  const recorded = async (lumen: Lumen, chat: string) => {
    const id = crypto.randomUUID();
    const folder = join(lumen.home.home, 'voice');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.kept`), Buffer.alloc(64_000));
    await lumen.call('POST', '/api/voice/kept/link', { ids: [id], chat, turn: 't' });
    return join(folder, `${id}.kept`);
  };
  const chatAbout = (lumen: Lumen, title: string) => {
    const chat = crypto.randomUUID();
    lumen.run("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, 1)", chat, title);
    return chat;
  };

  test('are counted in the list and go with the chats that are chosen, and only those', async () => {
    const lumen = start();
    const id = await note(lumen, WORD);
    const [goes, stays] = [chatAbout(lumen, `About ${WORD}`), chatAbout(lumen, `Also ${WORD}`)];
    const [gone, left] = [await recorded(lumen, goes), await recorded(lumen, stays)];
    const plan = await lumen.plan(id);
    expect(plan.chats.map(({ recordings }) => recordings)).toEqual([1, 1]);
    expect(await lumen.erase(id, { chats: [goes] })).toMatchObject({ finished: true });
    expect([existsSync(gone), existsSync(left)]).toEqual([false, true]);
    expect(lumen.app.store.getSetting('erase.sounds')).toBeNull();
  });

  test('that could not be deleted go at the next start', async () => {
    const lumen = start();
    const file = await recorded(lumen, 'chat-that-went');
    lumen.app.store.setSetting('erase.sounds', '["chat-that-went"]');
    lumen.close();
    const next = start({ ...lumen.home, cleanup: () => {} });
    expect(existsSync(file)).toBe(false);
    expect(next.app.store.getSetting('erase.sounds')).toBeNull();
  });
});

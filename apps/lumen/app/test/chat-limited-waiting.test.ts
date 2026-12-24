// A question can wait in line behind other answers. What the person changes meanwhile counts: it takes along only what they
// allowed when they sent it and still allow when its turn comes.
import { afterEach, describe, expect, test } from 'bun:test';
import { linkedOf } from '../src/chat/linked-choice';
import { observedChat } from '../src/chat/types';
import { cleanUp, LEFT, OUTSIDE } from './fixtures/limited-chat';
import { ASKED, until, waitingRoom } from './fixtures/waiting-room';

afterEach(cleanUp);

describe('a question that waits', () => {
  for (const [provider, thinking] of [['here', 'standard'], ['online', 'standard'], ['online', 'research']] as const) {
    test(`goes without linked records when they are included only meanwhile: ${provider}, ${thinking}`, async () => {
      const own = waitingRoom();
      const chat = own.open(own.limited);
      const { last, sent } = await own.answered(await own.wait(chat, () => own.choose(chat, true), { provider, thinking }));
      expect(last!.type).toBe('done');
      expect(sent).toHaveLength(thinking === 'research' ? 2 : 1);
      expect(sent.join()).toContain('river evening');
      expect(sent.join()).not.toMatch(OUTSIDE);
      expect(own.told.at(-1)).toBeNull();
      // What is stored and shown is what was sent, and the next question has them.
      const { activity } = own.chats.turns(chat).at(-1)!;
      expect(activity!.given!.within).toEqual([own.plans]);
      expect(activity!.elsewhere).toEqual(LEFT(own));
      expect(linkedOf(own.store, chat)).toBe(true);
      expect((await own.answered(await own.wait(chat, () => {}, { provider }))).sent.join()).toContain('Maple Oduya');
    });

    test(`goes without them when they are left out meanwhile, also when they are included again: ${provider}, ${thinking}`, async () => {
      for (const meanwhile of [[], [false], [false, true]]) {
        const own = waitingRoom();
        const chat = own.open(own.limited);
        own.include(chat);
        const { last, sent } = await own.answered(await own.wait(chat, async () => { for (const linked of meanwhile) await own.choose(chat, linked); }, { provider, thinking }));
        expect(last!.type).toBe('done');
        expect(sent.join()).toContain('river evening');
        if (meanwhile.length) expect(sent.join()).not.toMatch(OUTSIDE); else expect(sent.join()).toContain('Maple Oduya');
        expect(own.told.at(-1)).toBe(0);
        expect(own.chats.turns(chat).at(-1)!.activity!.given!.within).toEqual(meanwhile.length ? [own.plans] : undefined);
      }
    });
  }

  test('keeps its datasets: the change is refused, and one made past that stops it', async () => {
    const own = waitingRoom();
    const [chat, back] = [own.open(own.limited), own.open(own.limited)] as [string, string];
    const other = { kind: 'collections' as const, ids: [own.crew] };
    const stopped = await own.wait(chat, async () => {
      await expect(own.call('PATCH', `/api/chat/${chat}`, { scope: other })).rejects.toMatchObject({ code: 'generation_busy' });
      await expect(own.call('PATCH', `/api/chat/${chat}`, { scope: own.limited, linked: true })).rejects.toMatchObject({ code: 'generation_busy' });
      own.chats.update(chat, { scope: other });
    });
    expect(await stopped.ended).toMatchObject({ type: 'error', code: 'chat_stale' });
    expect(stopped.mine()).toEqual([]);
    expect(own.chats.turns(chat)).toEqual([]);
    // Changed and back again: the datasets are the ones it was sent with, and the yes was for before.
    own.include(back);
    const { sent } = await own.answered(await own.wait(back, () => { own.chats.update(back, { scope: other }); own.chats.update(back, { scope: own.limited }); own.include(back); }));
    expect(sent.join()).toContain('river evening');
    expect(sent.join()).not.toMatch(OUTSIDE);
  });

  test('takes no older answer along that was deleted meanwhile, or rests on a record that was', async () => {
    for (const what of ['nothing', 'the record', 'the record for good', 'the answer', 'the replaced answer'] as const) {
      const own = waitingRoom();
      const chat = own.open(own.limited);
      for (const [question, answer] of [['What about the Kiln repair?', 'I read that the door sticks.'], ['What about the Lantern workshop?', 'It is on the river evening.']] as const) {
        const from = own.requests.length;
        const ended = own.send(chat, question, 'here');
        await until(() => own.requests.length === from + 1);
        own.requests[from]!.end(answer);
        expect((await ended).type).toBe('done');
      }
      const [kiln, lantern] = own.chats.turns(chat);
      const waited = await own.wait(chat, () => {
        if (what === 'the record') own.store.deleteRecord(own.kiln);
        // The answers before it end right after this, before the runs look for a deletion again.
        if (what === 'the record for good') own.app.db.transaction(() => { own.store.deleteRecord(own.kiln); own.store.markErasure(); })();
        if (what === 'the answer') own.app.db.query('DELETE FROM chat_turns WHERE id = ?').run(kiln!.id);
        if (what === 'the replaced answer') own.app.db.query('DELETE FROM chat_turns WHERE id = ?').run(lantern!.id);
      }, { question: 'And the next one?', ...(what === 'the replaced answer' ? { replace: lantern!.id } : {}) });
      const { last, sent } = await own.answered(waited);
      if (what === 'nothing' || what === 'the record') {
        expect(last!.type).toBe('done');
        expect(sent.join().includes('I read that the door')).toBe(what === 'nothing');
      } else {
        expect(last).toEqual({ type: 'error', code: what === 'the record for good' ? 'answer_erased' : 'chat_stale' });
        expect(sent).toEqual([]);
      }
    }
  });

  test('is not even put together once something was deleted for good', () => {
    // The first word a run tells finds that too, so only this shows that the turns are not read then.
    const { app: { store }, chats, open, limited } = waitingRoom();
    const chat = open(limited);
    const { observed, erasures } = chats.forSend(chat, observedChat(chats.detail(chat)));
    expect(chats.afterWait(chat, observed, erasures)).toEqual([]);
    store.markErasure();
    expect(() => chats.afterWait(chat, observed, erasures)).toThrow('record_erased');
  });

  test('has its own choice beside another chat, and sends nothing once it is stopped or its chat is deleted', async () => {
    const own = waitingRoom();
    const [without, along] = [own.open(own.limited), own.open(own.limited)] as [string, string];
    own.include(along);
    const ended = [without, along].map((chat) => own.send(chat, ASKED, 'online'));
    await until(() => own.requests.length === 2);
    expect(own.requests.map(({ sent }) => sent.includes('Maple Oduya')).sort()).toEqual([false, true]);
    for (const { end } of own.requests) end();
    await Promise.all(ended);
    expect([without, along].map((chat) => own.chats.turns(chat)[0]!.activity!.given!.within)).toEqual([[own.plans], undefined]);
    for (const end of [(chat: string) => own.call('POST', `/api/chat/${chat}/stop`, {}), (chat: string) => { own.runs.drop(chat); own.chats.remove(chat); }]) {
      const chat = own.open(own.limited);
      own.include(chat);
      const waited = await own.wait(chat, () => end(chat));
      expect(await waited.ended).toMatchObject({ type: 'error', code: 'cancelled' });
      await Bun.sleep(30);
      expect(waited.mine()).toEqual([]);
    }
  });
});

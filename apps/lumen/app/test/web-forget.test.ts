// A record that is deleted for good leaves nothing in what answers keep of the web. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import type { ChatTurn } from '../src/chat/types';
import { cleanUp } from './fixtures/lookup-town';
import { asks, says } from './fixtures/lookup-wire';
import { coast, QUESTION, TYPED, web } from './fixtures/web-coast';

afterEach(cleanUp);

const page = (slug: string, title: string) => ({ url: `https://lamp-press.com/${slug}`, title, description: 'Lines of the search' });
/** Each search finds the next list of pages. */
const finds = (...lists: ReturnType<typeof page>[][]) => {
  const left = [...lists];
  return async () => Response.json({ success: true, creditsUsed: 2, data: { web: left.shift() ?? [] } });
};
type Own = Awaited<ReturnType<typeof coast>>;
const webOf = async (own: Own, chat: string) => (await own.detail(chat)).turns.map((turn: ChatTurn) => ({
  searches: turn.activity?.web?.searches, pages: turn.activity?.web?.pages.map(({ address }) => address.split('.com')[1]),
  steps: turn.activity?.steps.flatMap(({ lookup }) => lookup?.web ? [lookup.words ?? '-'] : []),
}));
/** Every value of every table, as text. */
const everything = ({ app }: Own) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
  .flatMap(({ name }) => { try { return app.db.query(`SELECT * FROM "${name}"`).values(); } catch { return []; } }).flat().map(String).join('\n').toLowerCase();

test('pages with its name in the title or the address go, in every spelling, and the others stay', async () => {
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => says('openai', 'See [W1], [W2], [W3] and [W4].')], { asShipped: true,
    reply: finds([page('prices', 'Lantern prices'), page('a', 'Workshop of Đỗ Thị Ngân'), page('do-thi-ngan-2026', 'A workshop'), page('%C4%90%E1%BB%97-Th%E1%BB%8B-Ng%C3%A2n', 'Another')]) });
  const ngan = own.add(own.people, { name: 'Đỗ Thị Ngân', note: 'Mends nets.' });
  const chat = await own.open();
  await own.ask(chat, QUESTION, undefined, TYPED);
  expect((await webOf(own, chat))[0]!.pages).toHaveLength(4);
  expect(everything(own)).toContain('do-thi-ngan');
  await own.erase(ngan);
  expect(await webOf(own, chat)).toEqual([{ searches: [{ words: 'lighthouse lanterns' }], pages: ['/prices'], steps: ['lighthouse lanterns'] }]);
  for (const part of ['do-thi-ngan', 'đỗ thị ngân', '%c4%90', 'đ%e1']) expect(everything(own)).not.toContain(part);
});

test('also written as one word, and beside a sign that stands for nothing', async () => {
  const own = await coast('openai', [() => says('openai', 'Yes.')], { asShipped: true });
  const [orla, ngan, short] = [{ name: 'Orla Fenwick', note: 'Mends nets.' }, { name: 'Đỗ Thị Ngân', note: 'Mends sails.' }, { name: 'Bo Li', note: 'Mends oars.' }].map((data) => own.add(own.people, data));
  const chat = await own.open();
  await own.ask(chat, 'Hello', undefined, TYPED);
  const addresses = ['https://orlafenwick.com/', 'https://lamp-press.com/%C4%90%E1%BB%97-Th%E1%BB%8B-Ng%C3%A2n?x=100%', 'https://lamp-press.com/nets?x=100%', 'https://lamp-press.com/bobolink'];
  const step = (words: string) => ({ kind: 'search', lookup: { kind: 'search', web: true, words } });
  own.app.store.db.query("UPDATE chat_turns SET activity = ? WHERE thread_id = ?").run(JSON.stringify({ mode: 'standard', steps: [step('orlafenwick nets'), step('nets')],
    web: { searches: [{ words: 'orlafenwick nets' }, { words: 'nets' }], pages: addresses.map((address, at) => ({ number: at + 1, title: 'Home', address, at: 1 })) } }), chat);
  const left = async () => { const { web, steps } = (await own.detail(chat)).turns[0]!.activity!; return { pages: web!.pages.map(({ address }) => addresses.indexOf(address)), words: web!.searches.map(({ words }) => words), steps: steps.map(({ lookup }) => lookup!.words) }; };
  await own.erase(short!);
  expect((await left()).pages).toEqual([0, 1, 2, 3]);
  await own.erase(ngan!);
  expect((await left()).pages).toEqual([0, 2, 3]);
  await own.erase(orla!);
  expect(await left()).toEqual({ pages: [2, 3], words: [undefined, 'nets'], steps: [undefined, 'nets'] });
});

test('after an allowed search for it no page of that answer stays, whatever the pages are called, also in a copy of the chat', async () => {
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => says('openai', 'About 900 [W1].'),
    () => asks('openai', [web('Orla Fenwick')], 2), () => says('openai', 'I may not look.'), () => asks('openai', [web('Orla Fenwick')], 3), () => says('openai', 'Found [W2].'),
    () => says('openai', 'Still [W1] and [W2].')], { asShipped: true, reply: finds([page('prices', 'Lantern prices')], [page('member/81', 'Members of the guild')]) });
  const orla = own.add(own.people, { name: 'Orla Fenwick', note: 'Mends nets.' });
  const [chat, other] = [await own.open(), await own.open()];
  await own.ask(chat, QUESTION, undefined, TYPED);
  await own.ask(chat, 'Who mends them?', undefined, TYPED);
  expect(own.sent).toHaveLength(1);
  const { words } = await own.request(`/api/chat/${chat}/web`) as { words: string };
  expect(words).toBe('orla fenwick');
  await own.request(`/api/chat/${chat}/web`, { allow: true, words }, 'PUT');
  await own.ask(chat, 'And now?', undefined, TYPED);
  expect(own.sent.map(({ body }) => body.query)).toEqual(['lighthouse lanterns', 'orla fenwick']);
  await own.ask(chat, 'Which pages were those?', undefined, TYPED);
  expect((await webOf(own, chat)).map(({ pages }) => pages)).toEqual([['/prices'], [], ['/member/81'], ['/prices', '/member/81']]);
  const end = (await own.detail(chat)).turns.at(-1)!;
  const { id: copy } = await own.request(`/api/chat/${chat}/copy`, { id: end.id, createdAt: end.createdAt }) as { id: string };
  // Another chat that found the same page with public words says nothing about the record.
  const { store } = own.app;
  await own.ask(other, 'Hello', undefined, TYPED);
  const kept = { searches: [{ words: 'guild' }], pages: [{ number: 1, title: 'Members of the guild', address: 'https://lamp-press.com/member/81', at: 1 }] };
  store.db.query("UPDATE chat_turns SET activity = json_set(activity, '$.web', json(?)) WHERE thread_id = ?").run(JSON.stringify(kept), other);

  await own.erase(orla);
  for (const id of [chat, copy]) expect((await webOf(own, id)).map(({ pages }) => pages)).toEqual([['/prices'], [], [], ['/prices']]);
  expect((await webOf(own, other))[0]!.pages).toEqual(['/member/81']);
  for (const part of ['orla', 'fenwick']) expect(everything(own)).not.toContain(part);
});

test('search words that name it go from the list and from the steps, and an opened address too', async () => {
  const own = await coast('openai', [() => says('openai', 'Yes.')], { asShipped: true });
  const orla = own.add(own.people, { name: 'Orla Fenwick', note: 'Mends nets.' });
  const chat = await own.open();
  await own.ask(chat, 'Hello', undefined, TYPED);
  const step = (words: string) => ({ kind: 'search', lookup: { kind: 'search', web: true, words } });
  const address = 'https://lamp-press.com/orla-fenwick';
  const activity = { mode: 'standard', steps: [step('Orla Fenwick nets'), step(address), step('nets')],
    web: { searches: [{ words: 'Orla Fenwick nets' }, { words: 'nets' }], pages: [{ number: 1, title: 'Nets', address, at: 1 }, { number: 2, title: 'More nets', address: 'https://lamp-press.com/nets', at: 1 }] } };
  own.app.store.db.query('UPDATE chat_turns SET activity = ? WHERE thread_id = ?').run(JSON.stringify(activity), chat);
  await own.erase(orla);
  expect(await webOf(own, chat)).toEqual([{ searches: [{}, { words: 'nets' }], pages: ['/nets'], steps: ['-', '-', 'nets'] }]);
});

test('an answer from before the record was made keeps its pages', async () => {
  const own = await coast('openai', [() => says('openai', 'Yes.')], { asShipped: true });
  const chat = await own.open();
  await own.ask(chat, 'Hello', undefined, TYPED);
  const { db } = own.app.store;
  db.query("UPDATE chat_turns SET activity = json_set(activity, '$.web', json(?)), created_at = 1000 WHERE thread_id = ?")
    .run(JSON.stringify({ searches: [{}], pages: [{ number: 1, title: 'Nets', address: 'https://lamp-press.com/nets', at: 1 }] }), chat);
  await own.erase(own.add(own.people, { name: 'Orla Fenwick', note: 'Mends nets.' }));
  expect((await webOf(own, chat))[0]!.pages).toEqual(['/nets']);
});

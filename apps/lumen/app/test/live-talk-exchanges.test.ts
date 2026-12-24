// Which words belong together, whatever order Google sends them in, and what is kept with them.
import { expect, test } from 'bun:test';
import type { Given } from '../src/chat/given';
import { type Exchange, Exchanges } from '../src/live-talk/exchanges';
import { mergeGiven, mergeRecalled, spokenOf } from '../src/live-talk/notes';

function sorted() {
  const done: Exchange[] = [];
  const exchanges = new Exchanges((exchange) => { done.push(exchange); }, () => 7);
  const piece = (role: 'user' | 'model', id: string, text: string, state: 'start' | 'more' | 'stop' = 'more') => exchanges.speech({ type: 'speech', id, role, text, state }).id;
  return { done, exchanges, piece, texts: () => done.map(({ heard, said }) => [heard, said]) };
}

test('a question whose words come after its answer began still belongs to it', () => {
  const { exchanges, piece, texts } = sorted();
  expect(piece('model', 'm1', 'The door')).toBe(0);
  expect(piece('user', 'u1', 'What about the kiln?')).toBe(0);
  piece('model', 'm1', ' sticks.');
  piece('user', 'u1', '', 'stop');
  piece('model', 'm1', '', 'stop');
  exchanges.close();
  expect(texts()).toEqual([['What about the kiln?', 'The door sticks.']]);
  expect(piece('user', 'u2', 'And then?')).toBe(1);
});

test('spoken over, an answer is kept as far as it came, and an unanswered question is not', () => {
  const { exchanges, piece, texts } = sorted();
  piece('user', 'u1', 'Tell me all.', 'stop');
  piece('model', 'm1', 'First', 'stop');
  exchanges.close(true);
  piece('user', 'u2', 'Stop.', 'stop');
  exchanges.end();
  expect(texts()).toEqual([['Tell me all.', 'First']]);
});

test('an exchange waits for its lookups, and is handed over once', () => {
  const { exchanges, piece, done } = sorted();
  piece('user', 'u1', 'And now?', 'stop');
  const { current } = exchanges;
  exchanges.lookup(current, 1);
  piece('model', 'm1', 'Well.', 'stop');
  exchanges.close();
  expect(done).toHaveLength(0);
  exchanges.end();
  exchanges.lookup(current, -1);
  exchanges.end();
  expect(done).toHaveLength(1);
});

test('in a natural talk a nod changes nothing, and anything else said over the answer is a new question', () => {
  const done: Exchange[] = [];
  const exchanges = new Exchanges((exchange) => { done.push(exchange); }, () => 7, true);
  const piece = (role: 'user' | 'model', id: string, text: string, state: 'start' | 'more' | 'stop' = 'more') => {
    const words = exchanges.words({ type: 'speech', id, role, text, state });
    return words === undefined ? undefined : { id: exchanges.speech({ type: 'speech', id, role, text: words, state }).id, words };
  };
  // The words of the first question can come after the answer began, also when they look like a nod.
  piece('model', 'm1', 'The library', 'start');
  expect(piece('user', 'u1', 'Okay, when does it open?', 'start')).toEqual({ id: 0, words: 'Okay, when does it open?' });
  piece('user', 'u1', '', 'stop');
  for (const [text, state] of [['', 'start'], ['Mm-hmm, ', 'more'], ['yeah.', 'more'], ['', 'stop']] as const) expect(piece('user', 'u2', text, state)).toBeUndefined();
  expect(piece('model', 'm1', ' opens in March.')).toMatchObject({ id: 0 });
  expect(piece('user', 'u3', 'Okay, ')).toBeUndefined();
  expect(piece('user', 'u3', 'stop.')).toEqual({ id: 1, words: 'Okay, stop.' });
  piece('user', 'u3', '', 'stop');
  piece('model', 'm1', '', 'stop');
  // "One moment" is not the answer while a lookup runs.
  const asking = exchanges.asking();
  exchanges.lookup(asking, 1);
  piece('model', 'm2', 'One moment.', 'stop');
  exchanges.idle();
  exchanges.lookup(asking, -1);
  expect(piece('model', 'm3', ' It is Lena.', 'stop')).toMatchObject({ id: 1 });
  exchanges.idle();
  // With nobody speaking over it, a short answer counts.
  expect(piece('user', 'u4', 'Yes.', 'stop')).toEqual({ id: 2, words: 'Yes.' });
  exchanges.end();
  expect(done.map(({ heard, said }) => [heard, said])).toEqual([['Okay, when does it open?', 'The library opens in March.'], ['Okay, stop.', 'One moment. It is Lena.']]);
  // Long noise is looked at in no time.
  const began = performance.now();
  exchanges.words({ type: 'speech', id: 'u5', role: 'user', text: 'm'.repeat(20_000) + 'x', state: 'more' });
  expect(performance.now() - began).toBeLessThan(500);
});

const note = (more: Partial<Given>): Given => ({ at: 5, edges: 1, records: [], named: [], start: null, ...more });

test('several lookups become one note that names every record once', () => {
  const merged = mergeGiven([
    note({ at: 9, edges: 3, connections: 2, records: [{ id: 'a', version: 1 }, { id: 'b', version: 2, part: [0, 5, 0] }, { id: 'c', version: 1, part: [0, 5, 0], from: 'a' }], named: ['d', 'a'] }),
    note({ at: 6, edges: 2, records: [{ id: 'a', version: 2 }, { id: 'b', version: 2 }, { id: 'c', version: 1, part: [5, 9, 0] }], named: ['d'] }),
  ], { at: 7, edges: 4 }, ['1', '2', '3', '4', '5', '6', '7'].map((id) => ({ id })));
  expect(merged).toEqual({
    at: 6, edges: 4, start: null, kept: '3', told: '1', named: ['d'],
    records: [{ id: 'a', version: 2 }, { id: 'b', version: 2 }, { id: 'c', version: 1, part: [0, 5, 0], from: 'a' }, { id: 'c', version: 1, part: [5, 9, 0] }],
  });
  expect(mergeGiven([], { at: 7, edges: 4 }, [])).toEqual({ at: 7, edges: 4, records: [], named: [], start: null });
  // An answer without a lookup had only what the chat is limited to. With lookups, all of them must have been.
  expect(mergeGiven([], { at: 7, edges: 4 }, [], ['p']).within).toEqual(['p']);
  expect(mergeGiven([note({ within: ['p'] }), note({})], { at: 7, edges: 4 }, [], ['p']).within).toBeUndefined();
  expect(mergeGiven([note({ within: ['p'] }), note({ within: ['q'] })], { at: 7, edges: 4 }, []).within).toEqual(['p', 'q']);
  expect(mergeRecalled([undefined])).toBeUndefined();
  expect(mergeRecalled([{ saved: ['m'], memories: 1 }, { profile: true, chats: [{ chat: 'x', turn: 'y' }] }, { chats: [{ chat: 'x', turn: 'y' }], records: ['r'], saved: ['m', 'n'], memories: 2 }]))
    .toEqual({ profile: true, memories: 2, chats: [{ chat: 'x', turn: 'y' }], records: ['r'], saved: ['m', 'n'] });
});

test('under the answer stand the records it speaks about and the ones opened for it', () => {
  const source = (id: string, title: string) => ({ id, title, collectionId: 'c', linked: false });
  const found = { records: new Map([[1, source('a', 'Lantern workshop')], [2, source('b', 'Kiln repair')], [3, source('c', 'Harbour evening')]]) };
  expect(spokenOf('The lantern workshop is in May.', [{ found }]).map(({ id }) => id)).toEqual(['a']);
  expect(spokenOf('It is in May.', [{ found, opened: 'b' }]).map(({ id }) => id)).toEqual(['b']);
  const library = { records: new Map(['Harbour library caterer', 'Harbour library team', 'Harbour library lamps'].map((title, index) => [index + 1, source(title, title)])) };
  expect(spokenOf('The caterer of the harbour library waits.', [{ found: library }]).map(({ id }) => id)).toEqual(['Harbour library caterer']);
});

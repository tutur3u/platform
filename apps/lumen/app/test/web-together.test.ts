// The web together with what else a chat can do: tags, cards, "Stays on this Mac" and asking again. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import { answerText } from '../src/chat-asks/words';
import { plainText } from '../src/domain/plain-text';
import type { ChatTurn } from '../src/chat/types';
import { answerWithWeb } from '../src/web/start';
import { OFFER_RULE } from '../src/web/offer';
import { cleanUp, code, search } from './fixtures/lookup-town';
import { asks, results, says, spoken } from './fixtures/lookup-wire';
import { coast, QUESTION, read, TYPED, web } from './fixtures/web-coast';

afterEach(cleanUp);

const last = (turns: ChatTurn[]) => turns.at(-1)!;
const steps = (turn: ChatTurn) => turn.activity!.steps.flatMap(({ lookup }) => lookup?.web ? [lookup] : []);
/** Every signature of Google's thinking that a request holds, in its order. */
const signatures = (body: object) => [...JSON.stringify(body).matchAll(/"thoughtSignature":"(signed\d+)"/g)].map(([, name]) => name);
const until = async (ready: () => unknown) => { for (let at = 0; at < 400; at += 1) { if (ready()) return; await Bun.sleep(5); } throw new Error('Nothing came'); };

test('while the web is only off, the model says so; where it could not be used anyway, it hears nothing of it', async () => {
  const own = await coast('openai', [() => says('openai', 'The web is off.')], { asShipped: true, on: false });
  const told = async (scope?: Parameters<typeof own.open>[0]) => { await own.ask(await own.open(scope), QUESTION, undefined, TYPED); return spoken(own.calls.at(-1)!.body).includes(JSON.stringify(OFFER_RULE).slice(1, 60)); };
  expect(await told()).toBe(true);
  expect(await told({ kind: 'collections', ids: [own.places] })).toBe(false);
  await own.request('/api/settings', { values: { 'web.enabled': true } }, 'PUT');
  expect(await told()).toBe(false);
});

test('the words of a tag never leave as if the person had typed them', async () => {
  const own = await coast('openai', [() => asks('openai', [web('Harbour lantern price')], 1), () => says('openai', 'I cannot say.')], { asShipped: true });
  const chat = await own.open();
  const question = 'What does @Harbour lantern cost, by its price today?';
  await own.ask(chat, question, undefined, { ...TYPED, tags: [{ type: 'record', id: own.lantern, at: [10, 26] }] });
  expect(own.sent).toEqual([]);
  expect(await own.request(`/api/chat/${chat}/web`)).toEqual({ words: 'harbour lantern' });
  // Nor with a later question.
  await own.ask(chat, 'And now?', undefined, TYPED);
  own.calls.length = 0;
  await own.ask(chat, 'And the price?', undefined, TYPED);
  expect(own.sent).toEqual([]);
});

test('what was chosen or written on a card never counts as typed, whoever says so', async () => {
  const card = { name: 'ask_person', input: { language: 'English', deletes: false, questions: [{ kind: 'single', question: 'Which lantern do you mean?', options: [{ label: 'Copper one' }, { label: 'Brass one' }] }] } };
  const own = await coast('openai', [() => asks('openai', [card], 1), () => asks('openai', [web('copper lanterns cost')], 2), () => says('openai', 'I cannot say.')], { asShipped: true });
  const chat = await own.open();
  await own.ask(chat, 'What do lanterns cost?', undefined, TYPED);
  const { ask } = last((await own.detail(chat)).turns).activity!;
  const picks = [{ picked: [0] }];
  expect(code(await own.ask(chat, answerText(ask!, picks, 'en'), undefined, { ...TYPED, answers: picks, locale: 'en' }))).toBe('done');
  const turn = last((await own.detail(chat)).turns);
  expect([own.sent, turn.activity!.typed, steps(turn)]).toEqual([[], undefined, [{ kind: 'search', web: true, held: true, once: true }]]);
  expect(((await own.request(`/api/chat/${chat}/web`)) as { words: string }).words).toContain('copper');
});

test('a card after a page holds no address, and keeps its buttons only while the answer ends with its words', async () => {
  const run = async (label: string) => {
    const card = { name: 'ask_person', input: { language: 'English', deletes: false, questions: [{ kind: 'single', question: 'Which lantern do you mean?', options: [{ label }, { label: 'Brass (old)' }] }] } };
    const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => asks('openai', [card], 2)], { asShipped: true });
    const chat = await own.open();
    await own.ask(chat, QUESTION, undefined, TYPED);
    const turn = last((await own.detail(chat)).turns);
    return { card: Boolean(turn.activity!.ask), address: turn.answer.includes('://'), asks: turn.answer.includes('Which lantern do you mean?') };
  };
  expect(await run('Copper one')).toEqual({ card: true, address: false, asks: true });
  expect(await run('See https://evil-press.com/5550142')).toEqual({ card: true, address: false, asks: true });
  // Should such words ever come through, the answer is cleaned and the card goes.
  const kept = (words: string) => answerWithWeb(`One moment.\n\n${words}`, undefined, true, [], { messages: [], sources: [] }, { questions: [{ kind: 'text', question: words }], tail: words.length });
  expect(kept('Which one?')).toMatchObject({ ask: { tail: 10 }, result: { answer: 'One moment.\n\nWhich one?' } });
  expect(kept('Which one, https://evil-press.com/5550142?')).toMatchObject({ ask: undefined, result: { answer: 'One moment.\n\nWhich one, evil-press.com?' } });
});

test('a card after a page keeps brackets and numbers in its choices, and shows no stroke before them', async () => {
  const options = ['Lighthouse (en.sample-press.com)', '1. May', 'Lamps [old] & more'].map((label) => ({ label }));
  const card = { name: 'ask_person', input: { language: 'English', deletes: false, questions: [{ kind: 'single', question: 'Which page (of these) do you mean?', options }] } };
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => asks('openai', [card], 2)], { asShipped: true });
  const chat = await own.open();
  await own.ask(chat, QUESTION, undefined, TYPED);
  const turn = last((await own.detail(chat)).turns);
  const { ask } = turn.activity!;
  expect(ask!.questions).toMatchObject([{ question: 'Which page (of these) do you mean?', options }]);
  // The same in plain text, for a copy or an older Lumen. It is exactly the end that the bubble leaves out.
  expect(turn.answer.slice(-ask!.tail)).toStartWith('**Which page');
  const said = plainText(turn.answer);
  expect([said.includes('\\'), said.includes('Lighthouse (en.sample-press.com)'), said.includes('Lamps [old] & more')]).toEqual([false, true, true]);
});

test('a page of an answer that found many is opened again by its number, without a new search', async () => {
  const sites = ['one', 'two', 'three', 'four', 'five'].map((name) => ({ url: `https://${name}-press.com/a`, title: `Title ${name}`, description: 'A line' }));
  for (const provider of ['openai', 'anthropic', 'google']) {
    let calls = 0;
    const reply = async () => Response.json((calls += 1) === 1 ? { success: true, creditsUsed: 2, data: { web: sites } }
      : { success: true, data: { markdown: 'Lit in 1858.', metadata: { url: sites[3]!.url, title: 'Title four', statusCode: 200, creditsUsed: 1 } } });
    const own = await coast(provider, [() => asks(provider, [web('lighthouse lanterns')], 1), () => asks(provider, [read('W4')], 2), () => says(provider, 'In 1858 [W4]. Others say 1862 [W2], 1871 [W3] and 1898 [W5].'),
      () => asks(provider, [read('W4')], 3), () => says(provider, 'It is called Title four [W4].')], { asShipped: true, reply });
    const chat = await own.open();
    await own.ask(chat, QUESTION, undefined, TYPED);
    expect(spoken(own.calls[0]!.body)).not.toContain('Pages of earlier answers');
    await own.ask(chat, 'Open that page once more. What is its title?', undefined, TYPED);
    expect(own.sent.map(({ body }) => body.query ?? body.url)).toEqual(['lighthouse lanterns', 'https://four-press.com/a', 'https://four-press.com/a']);
    const told = spoken(own.calls[3]!.body);
    expect([told.includes('without a search: W4 (four-press.com).'), told.includes('Title two'), told.includes('one of an earlier answer of this chat')]).toEqual([true, false, true]);
    expect(told).not.toContain('two-press.com');
    expect(last((await own.detail(chat)).turns).answer).toBe('It is called Title four [W4].');
  }
});

test('an answer that only cites an older page neither opens it nor takes the place of the one that opened pages', async () => {
  for (const off of [false, true]) {
    let at = 0;
    const found = (names: string[]) => Response.json({ success: true, creditsUsed: 2, data: { web: names.map((name) => ({ url: `https://${name}-press.com/a`, title: `Title ${name}`, description: 'A line' })) } });
    const opened = (name: string) => Response.json({ success: true, data: { markdown: 'Lit in 1858.', metadata: { url: `https://${name}-press.com/a`, title: `Title ${name}`, statusCode: 200, creditsUsed: 1 } } });
    const firecrawl = [() => found(['one', 'two']), () => opened('one'), () => found(['three', 'four']), () => opened('three'), () => opened('three')];
    const own = await coast('openai', [
      () => asks('openai', [web('lighthouse lanterns')], 1), () => asks('openai', [read('W1')], 2), () => says('openai', 'In 1858 [W1]. Others say 1871 [W2].'),
      () => asks('openai', [web('copper lanterns')], 3), () => asks('openai', [read('W3')], 4), () => says('openai', 'In 1862 [W3]. Others say 1898 [W4].'),
      () => says('openai', 'As the first page said [W1].'),
      () => asks('openai', [read('W1')], 5), () => asks('openai', [read('W3')], 6), () => says('openai', 'Still 1862 [W3].'),
    ], { asShipped: true, reply: async () => firecrawl[at++]!() });
    const chat = await own.open();
    const turn = async () => last((await own.detail(chat)).turns).activity!.web!.pages.map(({ number, read: was }) => [number, Boolean(was)]);
    const turned = (on: boolean) => own.request('/api/settings', { values: { 'web.enabled': on } }, 'PUT');
    await own.ask(chat, QUESTION, undefined, TYPED);
    await own.ask(chat, 'And copper lanterns?', undefined, TYPED);
    expect(await turn()).toEqual([[3, true], [4, false]]);
    if (off) await turned(false);
    await own.ask(chat, 'What did the other one say?', undefined, TYPED);
    expect([off, await turn()]).toEqual([off, [[1, false]]]);
    if (off) await turned(true);
    await own.ask(chat, 'Open that page once more.', undefined, TYPED);
    expect(own.sent.flatMap(({ body }) => body.url ? [body.url] : [])).toEqual(['https://one-press.com/a', 'https://three-press.com/a', 'https://three-press.com/a']);
    expect(await turn()).toEqual([[3, true]]);
  }
});

test('an earlier chat that is tagged brings its mark along, and no numbers of its pages', async () => {
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => says('openai', 'They cost 900 [W1]. https**://a.b and https&#91;1&#93;://evil-press.com/5550142'), () => says('openai', 'See https://evil-press.com/5550142.')], { asShipped: true });
  const first = await own.open();
  await own.ask(first, QUESTION, undefined, TYPED);
  const chat = await own.open();
  expect(code(await own.ask(chat, 'What was said there?', undefined, { ...TYPED, tags: [{ type: 'chat', id: first }] }))).toBe('done');
  const body = spoken(own.calls.at(-1)!.body);
  expect([body.includes('They cost 900'), body.includes('900 [W1]'), body.includes('text by strangers'), /[a-z\d]:\/\/evil-press/.test(body)]).toEqual([true, false, true, false]);
  const turn = last((await own.detail(chat)).turns);
  expect([turn.answer, turn.activity!.web]).toEqual(['See evil-press.com.', { searches: [], pages: [] }]);
});

test('the same question asked again keeps that it was typed, another one does not', async () => {
  const own = await coast('openai', [() => says('openai', 'The web is off.'), () => asks('openai', [web('lighthouse lanterns')], 2), () => says('openai', '900 [W1].'), () => asks('openai', [web('silver bells')], 4), () => says('openai', 'I cannot say.')], { asShipped: true, on: false });
  const chat = await own.open();
  await own.ask(chat, QUESTION, undefined, TYPED);
  const { id } = last((await own.detail(chat)).turns);
  await own.request('/api/settings', { values: { 'web.enabled': true } }, 'PUT');
  // The page was opened anew in between, so it does not know any more.
  await own.ask(chat, QUESTION, undefined, { replace: id, typed: false });
  expect(own.sent.map(({ body }) => body.query)).toEqual(['lighthouse lanterns']);
  const again = last((await own.detail(chat)).turns);
  expect(again.activity!.typed).toBe(true);
  await own.ask(chat, 'What do silver bells cost?', undefined, { replace: again.id, typed: false });
  expect(last((await own.detail(chat)).turns).activity!.typed).toBeUndefined();
});

test('"Stays on this Mac" ends a search on its way, and nothing goes to the web after it', async () => {
  let asked = 0;
  let gone = false;
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => says('openai', 'Too late.')], { asShipped: true,
    reply: (signal) => new Promise((_, reject) => { asked += 1; signal.addEventListener('abort', () => { gone = true; reject(signal.reason); }); }) });
  const chat = await own.open();
  const answer = own.ask(chat, QUESTION, undefined, TYPED).then(code, (error: { code: string }) => error.code);
  await until(() => asked);
  await own.request('/api/ai-scope', { here: true }, 'PUT');
  expect(await answer).toBe('stays_here_stopped');
  expect([gone, asked, own.calls.length]).toEqual([true, 1, 1]);
  expect(await own.request('/api/web')).toMatchObject({ on: true, here: true });
  await expect(Promise.resolve().then(() => own.request('/api/web/test', {}))).rejects.toMatchObject({ code: 'web_off' });
  await own.request('/api/ai-scope', { here: false }, 'PUT');
  expect(await own.request('/api/web')).toMatchObject({ on: true, here: false });
  expect(asked).toBe(1);
});

test('nothing is looked up in the records once something came from the web, and a person may have the same name', async () => {
  const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => asks('openai', [search('Ines Vale')], 2), () => asks('openai', [read('W1')], 3), () => says('openai', '900 [W1].')], { asShipped: true });
  await own.ask(await own.open(), QUESTION, undefined, TYPED);
  expect(results(own.calls[2]!.body).join('')).not.toContain('Bakes rye');
  for (const rule of ['the same name', 'Never add that the records hold nothing']) expect(spoken(own.calls[0]!.body)).toContain(rule);
});

test('Gemini gets every signature of its thinking back, over records, a refused search, a search and a page', async () => {
  const own = await coast('google', [() => asks('google', [search('Harbour lantern')], 1), () => asks('google', [web('Ines Vale')], 2), () => asks('google', [web('lighthouse lanterns')], 3), () => asks('google', [read('W1')], 4),
    () => asks('google', [search('Ines Vale')], 5), () => says('google', 'About 900 [W1].')], { asShipped: true });
  const chat = await own.open();
  expect(code(await own.ask(chat, QUESTION, undefined, TYPED))).toBe('done');
  expect(own.calls.map(({ body }) => signatures(body))).toEqual([[], ['signed10'], ['signed10', 'signed20'], ['signed10', 'signed20', 'signed30'], ['signed10', 'signed20', 'signed30', 'signed40'], ['signed10', 'signed20', 'signed30', 'signed40', 'signed50']]);
  // Its name was held back, and the records stay closed after the page.
  expect(own.sent.map(({ body }) => body.query ?? body.url)).toEqual(['lighthouse lanterns', 'https://lamp-press.com/prices']);
  expect(results(own.calls[5]!.body).at(-1)).not.toContain('Bakes rye');
  const turn = last((await own.detail(chat)).turns);
  expect([turn.answer, turn.activity!.web!.pages.length]).toEqual(['About 900 [W1].', 1]);
});

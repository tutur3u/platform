// The answer is asked for in the same way with and without a first message, to the last byte. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import { closeAll, open as openChat, PROVIDERS, type SentRequest, settled, WIRE } from './fixtures/answer-wire';
import { cleanUp, code, NEEDLE, search, town } from './fixtures/lookup-town';
import { asks, says, spoken } from './fixtures/lookup-wire';

afterEach(() => { cleanUp(); closeAll(); });

const isFirst = (body: Record<string, unknown>) => spoken(body).includes('Name what has to be looked up for it');
/** What becomes of the first message. Without one is asked first and once more at the end, after all that went wrong. */
const WAYS = ['none', 'shown', 'nothing to say', 'not in the question', 'refused as a request', 'refused for the key', 'too many requests', 'fails', 'breaks off', 'late', 'none again'] as const;
type Way = (typeof WAYS)[number];
const REFUSED: Partial<Record<Way, number>> = { 'refused as a request': 400, 'refused for the key': 401, 'too many requests': 429, fails: 500 };
const SAID: Partial<Record<Way, string>> = { shown: 'harbour lantern', 'nothing to say': '-', 'not in the question': 'Ines has lost it' };
function first(provider: string, way: Way) {
  if (REFUSED[way]) return Response.json({ error: { message: 'no', type: 'invalid_request_error', code: REFUSED[way] } }, { status: REFUSED[way] });
  if (way === 'breaks off') return new Response(new ReadableStream({ start: (to) => to.error(new Error('connection reset')) }), { headers: { 'content-type': 'text/event-stream' } });
  return says(provider, SAID[way] ?? 'harbour lantern');
}
/**
 * A chat has a new name each time, and so has a look-up that the provider sent without one, as Google does here. Each gets
 * the same name by its place, wherever it stands. Nothing else may differ.
 */
function without(chat: string, requests: readonly SentRequest[]) {
  const named = [...new Set(requests.flatMap(({ body }) => [...body.matchAll(/"functionCall":\{"id":"([A-Za-z0-9]{16})"/g)].map(([, id]) => id!)))];
  return requests.map(({ url, headers, body, method }) => ({ method, url, headers, body: named.reduce((text, id, at) => text.replaceAll(id, `look-up ${at + 1}`), body.replaceAll(chat, 'this chat')) }));
}

const CASES = [...PROVIDERS.map((provider) => [provider, 'standard', 'everything'] as const), ['google', 'summary', 'everything'] as const, ['openai', 'research', 'everything'] as const, ['anthropic', 'standard', 'one dataset'] as const];
test.each(CASES)('the requests for an answer and its lookups, and for the next answer, are the same whatever becomes of the first message (%s, %s, a chat about %s)', async (provider, thinking, about) => {
  let way: Way = 'none';
  let round = 0;
  let replied = Promise.withResolvers<void>();
  let shown = Promise.withResolvers<void>();
  let answered = Promise.withResolvers<void>();
  const own = await town(provider, [async ({ body }) => {
    if (isFirst(body)) {
      if (way === 'late') await answered.promise;
      setTimeout(replied.resolve, 20);
      return first(provider, way);
    }
    if (spoken(body).includes('public research plan')) return Response.json(WIRE[provider]!.whole('Look for who keeps it.'));
    round += 1;
    if (round === 1) return asks(provider, [search('Ines Vale')], 1);
    // It stands in the chat before the answer goes on with what was found.
    if (round === 2 && way === 'shown') await shown.promise;
    return says(provider, round === 2 ? 'Ines Vale keeps it [1].' : 'Since spring.');
  }]);
  const at = Date.now();
  own.app.generation.now = () => at;
  // Each one that breaks off stays counted with all it can cost, so with a limit the later ones would not be sent.
  own.app.mind.configure({ aiDailyUsd: null });
  // The answer is put together only after the first message came or failed, unless that is late.
  const ranking = (own.app.generation as unknown as { embeddings: { rankQuestion: (...input: unknown[]) => Promise<unknown> } }).embeddings;
  const rank = ranking.rankQuestion.bind(ranking);
  ranking.rankQuestion = async (...input) => {
    if (!way.startsWith('none') && way !== 'late') await replied.promise;
    return rank(...input);
  };

  const seen = new Map<Way, SentRequest[]>();
  for (way of WAYS) {
    const before = own.calls.length;
    const opening = !way.startsWith('none');
    round = 0;
    shown = Promise.withResolvers();
    const chat = await own.open(about === 'everything' ? undefined : { kind: 'collections', ids: [own.places] });
    const said: string[] = [];
    for (const question of [NEEDLE, 'And since when?']) {
      replied = Promise.withResolvers();
      answered = Promise.withResolvers();
      const events = await own.ask(chat, question, (event) => {
        if (event.type === 'opening') { said.push(event.text); shown.resolve(); }
        if (event.type === 'delta') answered.resolve();
      }, { opening, thinking });
      expect([way, code(events)]).toEqual([way, 'done']);
    }
    const calls = own.calls.slice(before);
    // One for each question. A provider that turns a request down is asked once more, more plainly.
    expect([way, calls.filter(({ body }) => isFirst(body)).length]).toEqual([way, !opening ? 0 : way === 'refused as a request' ? 4 : 2]);
    expect([way, said]).toEqual([way, way === 'shown' ? ['I’ll look through your records for “harbour lantern”.'] : []]);
    seen.set(way, without(chat, calls.filter(({ body }) => !isFirst(body)).map(({ sent }) => sent)));
    // What one chat said must not reach the next.
    await own.request(`/api/chat/${chat}`, {}, 'DELETE');
  }

  const plain = seen.get('none')!;
  // The answer, what it looked up, and the next question, each with all it needs. Research writes a plan for each question too.
  expect(plain).toHaveLength(thinking === 'research' ? 5 : 3);
  // Ines stands in another dataset than the lantern, so a chat about that one gets nothing of the record.
  expect(plain.some(({ body }) => body.includes('555 0142'))).toBe(about === 'everything');
  expect(plain.some(({ body }) => body.includes('Kept by Ines Vale since spring'))).toBe(true);
  expect(plain.at(-1)!.body).toContain('Ines Vale keeps it');
  expect(plain.every(({ body }) => !body.includes('look through your records for'))).toBe(true);
  // Its call and what it found keep belonging to each other.
  if (provider === 'google') expect(plain[1]!.body.match(/"id":"look-up 1"/g)).toHaveLength(2);
  for (const other of WAYS.slice(1)) for (const [index, request] of plain.entries()) expect([other, index, seen.get(other)![index]]).toEqual([other, index, request]);
  for (const other of WAYS) expect([other, seen.get(other)!.length]).toEqual([other, plain.length]);
}, 60_000);

test('the same on this computer, where the answer waits for the first message', async () => {
  const seen = new Map<Way, SentRequest[]>();
  const at = Date.now();
  for (const way of WAYS) {
    const opened = await openChat('ollama', async (init) => {
      if (!isFirst(JSON.parse(String(init.body)))) return says('ollama', 'The willow [1].');
      if (way === 'late') await new Promise((resolve) => init.signal!.addEventListener('abort', resolve, { once: true }));
      return first('ollama', way);
    });
    opened.app.generation.now = () => at;
    const events = await (await opened.send('standard', { opening: !way.startsWith('none') })).until();
    expect([way, events.at(-1)!.type]).toEqual([way, 'done']);
    await settled(() => (opened.calls.length > 1) === !way.startsWith('none'));
    const answers = opened.calls.filter(({ body }) => !isFirst(body));
    expect([way, answers.length, opened.calls.length > answers.length]).toEqual([way, 1, !way.startsWith('none')]);
    seen.set(way, answers.map(({ sent }) => ({ ...sent, headers: sent.headers.filter(([name]) => name !== 'authorization') })));
  }
  const plain = seen.get('none')!;
  expect(plain[0]!.body).toContain('Willow');
  for (const other of WAYS.slice(1)) expect([other, seen.get(other)]).toEqual([other, plain]);
}, 60_000);

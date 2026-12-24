// A first message and a lookup in the same answer, with a pretend provider. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import { PROVIDERS } from './fixtures/answer-wire';
import { cleanUp, code, search, town } from './fixtures/lookup-town';
import { asks, results, says, spoken } from './fixtures/lookup-wire';

afterEach(cleanUp);
const FIRST = 'I’ll look through your records for “harbour lantern”.';
const isFirst = (body: Record<string, unknown>) => spoken(body).includes('Name what has to be looked up for it');

test('in a chat about one dataset it gets the question alone, and names nothing that only stands outside', async () => {
  const seen: string[] = [];
  const own = await town('google', [async ({ body }) => {
    if (!isFirst(body)) { await Bun.sleep(2_500); return says('google', 'Ines Vale keeps it.'); }
    seen.push(spoken(body));
    return says('google', 'Ines Vale\nharbour lantern\nCopper Mill');
  }]);
  const events = await own.ask(await own.open({ kind: 'collections', ids: [own.people] }), undefined, () => {}, { opening: true });
  expect(events.flatMap((event) => event.type === 'opening' ? [event.text] : [])).toEqual([FIRST]);
  expect(seen).toHaveLength(1);
  expect(seen[0]).toContain('Who keeps the harbour lantern?');
  expect(seen[0]).not.toMatch(/Ines|Copper Mill|555 0142|Porter/);
});

test.each(PROVIDERS)('the first message stays above an answer that looked something up, and every request is counted (%s)', async (provider) => {
  let shown = () => {};
  const seen = new Promise<void>((resolve) => { shown = resolve; });
  let round = 0;
  const own = await town(provider, [async ({ body }) => {
    if (isFirst(body)) return says(provider, 'harbour lantern');
    if (++round === 1) return asks(provider, [search('Ines Vale')], 1);
    // The answer waits for it, so that the order is the same in every run.
    await Promise.race([seen, Bun.sleep(5_000)]);
    return says(provider, 'Ines Vale keeps it.');
  }]);
  const chat = await own.open();
  const events = await own.ask(chat, undefined, (event) => { if (event.type === 'opening') shown(); }, { opening: true });
  expect(code(events)).toBe('done');
  expect(events.flatMap((event) => event.type === 'opening' ? [event.text] : [])).toEqual([FIRST]);
  expect(events.findIndex(({ type }) => type === 'opening')).toBeLessThan(events.findIndex(({ type }) => type === 'delta'));

  const [first, ...answering] = [...own.calls].sort((a, b) => Number(isFirst(b.body)) - Number(isFirst(a.body))).map(({ body }) => body);
  expect(answering).toHaveLength(2);
  // It may look nothing up and gets no record.
  expect(first).not.toHaveProperty('tools');
  expect(spoken(first!)).not.toContain('555 0142');
  expect(results(answering[1]!).join()).toContain('555 0142');

  const [turn] = (await own.detail(chat)).turns;
  expect(turn).toMatchObject({ answer: 'Ines Vale keeps it.', activity: { opening: FIRST }, usage: { inputTokens: 30, outputTokens: 15 } });
  expect(turn!.activity!.steps.some(({ lookup }) => lookup)).toBe(true);
  expect(own.usage()).toHaveLength(3);
});

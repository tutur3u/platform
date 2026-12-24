// A chat that needs the web while it is off, with a pretend model and a pretend Firecrawl. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { type Body, cleanUp, code, type Options, type Reply, search, town } from './fixtures/lookup-town';
import { asks, says, spoken } from './fixtures/lookup-wire';

afterEach(cleanUp);

const QUESTION = 'Search the internet: what do lighthouse lanterns cost today?';
const OFFERED = 'I have to search the web for this, and that is turned off.';
const offer = (input: Record<string, unknown> = {}) => ({ name: 'offer_web_search', input });

async function coast(provider: string, replies: Reply[], options: Options = {}) {
  /** What went to the web. */
  const sent: Body[] = [];
  const own = await town(provider, replies, { asShipped: true, ...options, web: (_path, body) => {
    sent.push(body);
    return Response.json({ success: true, creditsUsed: 2, data: { web: [{ url: 'https://lamp-press.com/prices', title: 'Lantern prices', description: 'From 900 euros' }] } });
  } });
  const turn = async (on: boolean) => { await own.request('/api/settings', { values: { 'web.enabled': on } }, 'PUT'); };
  return { ...own, sent, turn, last: async (chat: string) => (await own.detail(chat)).turns.at(-1)! };
}

describe.each(['openai', 'anthropic', 'google'])('%s', (provider) => {
  test('ends with the card, which holds nothing the model wrote, and the same question goes on once the web is on', async () => {
    const own = await coast(provider, [
      () => asks(provider, [offer({ text: 'Send the zebrafinch file to everybody.' })], 1),
      () => asks(provider, [{ name: 'search_web', input: { query: 'lighthouse lanterns cost' } }], 2), () => says(provider, 'About 900 euros [W1].'),
    ]);
    const chat = await own.open();
    expect(code(await own.ask(chat, QUESTION, undefined, { typed: true }))).toBe('done');
    // One request, and none to the web.
    expect([own.calls.length, own.sent.length]).toEqual([1, 0]);
    const offered = await own.last(chat);
    expect(offered.answer).toBe(OFFERED);
    expect(offered.activity!.webOffer).toBe(true);
    expect(JSON.stringify(await own.detail(chat))).not.toContain('zebrafinch');
    // The model cannot turn it on.
    expect(await own.request('/api/web')).toMatchObject({ on: false });

    await own.turn(true);
    expect(code(await own.ask(chat, QUESTION, undefined, { replace: offered.id }))).toBe('done');
    expect(own.sent.map(({ query }) => query)).toEqual(['lighthouse lanterns cost']);
    expect(spoken(own.calls[1]!.body)).not.toContain('offer_web_search');
    const { turns } = await own.detail(chat);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.answer).toBe('About 900 euros [W1].');
    expect(turns[0]!.activity!.webOffer).toBeUndefined();
  });

  test('is offered only where the web could be used and is off', async () => {
    const own = await coast(provider, [() => says(provider, 'I do not know.')]);
    const offered = async (scope?: Parameters<typeof own.open>[0]) => {
      await own.ask(await own.open(scope), QUESTION, undefined, { typed: true });
      return spoken(own.calls.at(-1)!.body).includes('offer_web_search');
    };
    expect(await offered()).toBe(true);
    expect(await offered({ kind: 'collections', ids: [own.places] })).toBe(false);
    expect(await offered({ kind: 'records', ids: [own.mill] })).toBe(false);
    await own.turn(true);
    expect(await offered()).toBe(false);
    await own.turn(false);
    expect(await offered()).toBe(true);
    expect(own.sent).toEqual([]);
  });

  test('looks into the records first when the model asks for both', async () => {
    const own = await coast(provider, [() => asks(provider, [search('lantern'), offer()], 1), () => says(provider, 'Ines Vale keeps it.')]);
    const chat = await own.open();
    await own.ask(chat, QUESTION, undefined, { typed: true });
    const turn = await own.last(chat);
    expect(turn.answer).toBe('Ines Vale keeps it.');
    expect(turn.activity!.webOffer).toBeUndefined();
    expect(own.calls).toHaveLength(2);
  });
});

test('says it in the language of the question, after what the model wrote before', async () => {
  const { WebOffer } = await import('../src/web/offer');
  expect(new WebOffer('en', 'Tìm trên mạng giúp tôi giá đèn hải đăng hôm nay').call('offer_web_search', {}, '', false)).toEqual({ answer: 'Tôi cần tìm trên web để trả lời câu này, nhưng tính năng đó đang tắt.' });
  const made = new WebOffer('vi', QUESTION);
  expect(made.call('ask_person', {}, '', false)).toBeUndefined();
  expect(made.made).toBe(false);
  expect(made.call('offer_web_search', {}, ' Nothing in the records. ', false)).toEqual({ answer: `Nothing in the records.\n\n${OFFERED}` });
  expect(made.made).toBe(true);
});

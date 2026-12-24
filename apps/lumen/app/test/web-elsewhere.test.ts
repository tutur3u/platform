// The web in the chat works in Lumen on a Mac only. Everywhere else the server refuses it, whatever the page or an older setting says. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { Firecrawl } from '../src/web/firecrawl';
import { OFFER_RULE } from '../src/web/offer';
import { cleanUp } from './fixtures/lookup-town';
import { asks, says, spoken } from './fixtures/lookup-wire';
import { coast, QUESTION, read, TYPED, web } from './fixtures/web-coast';

afterEach(cleanUp);
const refused = (run: () => unknown) => expect(Promise.resolve().then(run)).rejects.toMatchObject({ code: 'web_elsewhere', status: 409 });

describe.each(['linux', 'win32'])('%s', (platform) => {
  test('it cannot be turned on, and nothing of that request is saved', async () => {
    const own = await coast('openai', [() => says('openai', 'Yes.')], { asShipped: true, on: false, platform });
    await refused(() => own.request('/api/settings', { values: { 'web.enabled': true, 'web.dailyCredits': 20 } }, 'PUT'));
    expect(own.app.store.getSetting('web.enabled')).toBeNull();
    expect(await own.status()).toMatchObject({ on: false, elsewhere: true, daily: 60 });
    // Everything else can still be changed, and the switch can be put back.
    await own.request('/api/settings', { values: { 'web.dailyCredits': 20, 'web.enabled': false } }, 'PUT');
    expect(await own.status()).toMatchObject({ on: false, elsewhere: true, daily: 20 });
  });

  test('a project that comes from a Mac with the web turned on sends nothing', async () => {
    const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => asks('openai', [read('W1')], 2), () => says('openai', 'I cannot say.')], { asShipped: true, on: false, platform });
    own.app.store.setSetting('web.enabled', 'true');
    expect(await own.status()).toMatchObject({ on: false, elsewhere: true });
    const chat = await own.open();
    await own.ask(chat, `${QUESTION} See https://lamp-press.com/prices`, undefined, TYPED);
    const first = spoken(own.calls[0]!.body);
    expect(first).toContain('search_records');
    // Neither the tools nor the offer to turn it on.
    for (const part of ['search_web', 'read_web_page', JSON.stringify(OFFER_RULE).slice(1, 60)]) expect(first).not.toContain(part);
    const turn = (await own.detail(chat)).turns.at(-1)!;
    expect([turn.activity!.web, turn.activity!.webOffer]).toEqual([undefined, undefined]);
    await refused(() => own.request('/api/web/test', {}));
    await refused(() => own.request(`/api/chat/${chat}/web`, { allow: true, words: 'ines' }, 'PUT'));
    expect(own.sent).toEqual([]);
  });
});

test('on a Mac it is off until somebody turns it on', async () => {
  const own = await coast('openai', [], { asShipped: true, on: false });
  expect(await own.status()).toMatchObject({ on: false });
  expect(await own.status()).not.toHaveProperty('elsewhere');
  await own.request('/api/settings', { values: { 'web.enabled': true } }, 'PUT');
  expect(await own.status()).toMatchObject({ on: true });
});

test('a request says that it comes from Lumen, and nothing about the person or the computer', async () => {
  const seen: Record<string, string>[] = [];
  const crawl = new Firecrawl(async (_, init) => { seen.push(Object.fromEntries(new Headers(init!.headers))); return Response.json({ success: true, data: { web: [] } }); });
  await crawl.search('nets', null, AbortSignal.timeout(1_000));
  await crawl.search('nets', 'invented', AbortSignal.timeout(1_000));
  expect(seen).toEqual([{ 'content-type': 'application/json', 'user-agent': 'Lumen' }, { 'content-type': 'application/json', 'user-agent': 'Lumen', authorization: 'Bearer invented' }]);
});

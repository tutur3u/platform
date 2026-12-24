// The web goes from this computer straight to Firecrawl. Whatever Lumen does for a whole answer and for the test in Settings, nothing but
// Firecrawl and the provider of the chosen model may be reached: an address that is not on this short list fails, so also every one of Tuturuuu. Everything is invented.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { WIRE } from './fixtures/answer-wire';
import { cleanUp, code } from './fixtures/lookup-town';
import { asks, says, spoken } from './fixtures/lookup-wire';
import { coast, QUESTION, read, TYPED, web } from './fixtures/web-coast';

const requests = new Set<string>();
const names = new Set<string>();
const heard = (what: 'request' | 'name', host: string) => { (what === 'request' ? requests : names).add(host); };
/** The other ways out, past the `fetch` that a test hands to Lumen. */
const real = { fetch: globalThis.fetch };
const undo: (() => void)[] = [];
const close = (owner: object, name: string, kind: string) => {
  const before = Reflect.get(owner, name);
  Reflect.set(owner, name, closed(kind));
  undo.push(() => { Reflect.set(owner, name, before); });
};
const closed = (kind: string) => (...given: unknown[]) => {
  const [to] = given;
  const text = to instanceof Request ? to.url : typeof to === 'string' || to instanceof URL ? String(to) : String((to as { host?: string } | undefined)?.host ?? '');
  heard('request', `${kind} ${text}`);
  throw new TypeError('no other network');
};
beforeAll(() => {
  close(globalThis, 'fetch', 'fetch');
  for (const name of ['request', 'get']) { close(http, name, 'http'); close(https, name, 'https'); }
  for (const name of ['connect', 'createConnection']) close(net, name, 'net');
  close(tls, 'connect', 'tls');
  close(Bun, 'connect', 'bun');
  close(dns, 'lookup', 'dns');
  close(dns.promises, 'lookup', 'dns');
});
afterAll(() => {
  for (const back of undo.splice(0)) back();
});
beforeEach(() => { requests.clear(); names.clear(); });
afterEach(cleanUp);
/** Longer than anything that is sent without waiting for it. */
const later = () => Bun.sleep(80);

describe.each(['openai', 'anthropic', 'google'])('%s', (provider) => {
  test('a search, an opened page, a held search and the test in Settings reach only Firecrawl and the provider', async () => {
    const own = await coast(provider, [() => asks(provider, [web('lighthouse lanterns')], 1), () => asks(provider, [read('W1')], 2), () => asks(provider, [web('Ines Vale')], 3), () => says(provider, 'About 900 [W1].')], { asShipped: true, changes: true, heard });
    const chat = await own.open();
    expect(code(await own.ask(chat, QUESTION, undefined, TYPED))).toBe('done');
    expect(await own.request('/api/web/test', {})).toEqual({ results: 1 });
    await later();
    // Both of them happened.
    expect(own.sent.map(({ body }) => body.query ?? body.url)).toEqual(['lighthouse lanterns', 'https://lamp-press.com/prices', 'weather']);
    expect([...requests].sort()).toEqual(['api.firecrawl.dev', WIRE[provider]!.host].sort());
    // Of names only the site that was found is looked up here.
    expect([...names]).toEqual(['lamp-press.com']);
  }, 30_000);
});

test('a redirect of Firecrawl is not followed, wherever it leads', async () => {
  let arrived = 0;
  const other = Bun.serve({ port: 0, fetch: () => { arrived += 1; return Response.json({ success: true, data: { web: [] } }); } });
  let status = 302;
  const first = Bun.serve({ port: 0, fetch: () => new Response(null, { status, headers: { location: `http://localhost:${other.port}/api` } }) });
  try {
    const own = await coast('openai', [() => asks('openai', [web('lighthouse lanterns')], 1), () => says('openai', 'I cannot say.')], { asShipped: true, heard,
      // As Lumen asked for it, only at another address.
      reply: (signal, init) => real.fetch(`http://localhost:${first.port}/v2/search`, { ...init, signal }) });
    for (status of [301, 302, 307, 308]) await expect(Promise.resolve().then(() => own.request('/api/web/test', {}))).rejects.toMatchObject({ code: 'web_failed' });
    await own.ask(await own.open(), QUESTION, undefined, TYPED);
    await later();
    expect(own.sent).toHaveLength(5);
    expect(arrived).toBe(0);
    // The same request without that rule would have arrived.
    await real.fetch(`http://localhost:${first.port}/`, { method: 'POST', body: 'x' });
    expect(arrived).toBe(1);
  } finally { await Promise.all([first.stop(true), other.stop(true)]); }
}, 30_000);

test.each([true, false])('a model of Tuturuuu AI Studio gets nothing with which to use the web, as Lumen is shipped: %p', async (asShipped) => {
  const own = await coast('tuturuuu-ai', [() => asks('tuturuuu-ai', [web('lighthouse lanterns')], 1), () => says('tuturuuu-ai', 'I do not know.')], { asShipped, heard });
  await own.ask(await own.open(), QUESTION, undefined, TYPED);
  await later();
  // Only what Lumen sent, not the call that this pretend model makes up.
  expect(own.calls.length).toBeGreaterThan(0);
  for (const tool of ['search_web', 'read_web_page']) expect(spoken(own.calls[0]!.body)).not.toContain(tool);
  expect(own.sent).toEqual([]);
  expect([...requests]).toEqual(['ai.tuturuuu.com']);
}, 30_000);

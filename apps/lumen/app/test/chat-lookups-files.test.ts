// Lookups in a question that a file goes along with. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import type { AddedOriginal } from '../src/chat-files/types';
import { WIRE } from './fixtures/answer-wire';
import { cleanUp, code, type Reply, search, town } from './fixtures/lookup-town';
import { asks, results, says, spoken } from './fixtures/lookup-wire';
import { named } from './fixtures/named-files';
import { pdfFile, says as line } from './pdf-files';

afterEach(cleanUp);

const PDF = Buffer.from('%PDF-').toString('base64').slice(0, 6);

/** A question that a PDF goes along with, as the row above Send named it. */
async function withPdf(provider: string, replies: Reply[], meanwhile: (own: Awaited<ReturnType<typeof town>>, record: string) => unknown = () => {}) {
  let first = true;
  const own = await town(provider, replies.map((reply): Reply => async (...now) => {
    if (first) await meanwhile(own, original.record);
    first = false;
    return reply(...now);
  }));
  const { original } = await own.request('/api/chat-files', { name: 'offer.pdf', data: Buffer.from(pdfFile({ pages: [line('The oven costs 4200 euros')] })).toString('base64'), locale: 'en' }) as AddedOriginal;
  const page = { kind: 'files', ids: [original.record] };
  const pictures = named(own.store, page, { provider, model: WIRE[provider]!.model, place: 'cloud', whole: [original.record] });
  const chat = await own.open();
  const events = await own.ask(chat, 'Who keeps the harbour lantern, and what does the oven cost?', () => {}, { page, pictures });
  return { ...own, events, turn: (await own.detail(chat)).turns.at(-1), files: own.calls.map(({ body }) => spoken(body).includes(PDF)) };
}

test.each(['anthropic', 'google'])('a PDF is there in the request after a lookup too (%s)', async (provider) => {
  const { calls, events, files } = await withPdf(provider, [() => asks(provider, [search('Ines Vale')], 1), () => says(provider, 'Ines, and 4200 euros.')]);
  expect(code(events)).toBe('done');
  expect(files).toEqual([true, true]);
  expect(results(calls[1]!.body)[0]).toContain('555 0142');
}, 60_000);

test.each(['anthropic', 'google'])('a refused PDF goes in words, and the lookups begin anew with the numbers of that request (%s)', async (provider) => {
  const refused = () => Response.json({ error: { message: 'cannot read this file' } }, { status: 400 });
  for (const before of [[], [() => asks(provider, [search('Ines Vale')], 1)]] as Reply[][]) {
    const { calls, events, files, turn, ines, usage } = await withPdf(provider, [...before, refused,
      () => asks(provider, [search('Ines Vale')], 1), (_, number) => says(provider, `Call 555 0142 [${number('555 0142')}]. It costs 4200 euros.`)]);
    expect(code(events)).toBe('done');
    expect(files).toEqual([...before.map(() => true), true, false, false]);
    // The words of the file are there, and nothing that was looked up before.
    const again = calls.at(-2)!.body;
    expect(spoken(again)).toContain('4200 euros');
    expect(results(again)).toEqual([]);
    expect(results(calls.at(-1)!.body)).toHaveLength(1);
    const cited = Number(/\[(\d+)\]/.exec(turn!.answer)![1]);
    expect(turn!.sources[cited - 1]!.id).toBe(ines);
    // Each request is counted. The one that was turned down is not paid for, so the cost of the answer is known.
    expect(usage()).toHaveLength(before.length + 3);
    expect(turn!.usage).toMatchObject({ inputTokens: 10 * (before.length + 2), outputTokens: 5 * (before.length + 2) });
    expect(turn!.usage!.costUsd).toBeGreaterThan(0);
  }
}, 60_000);

test.each([
  ['deleted', (own, record) => own.store.deleteRecord(record)],
  ['deleted for good', (own, record) => own.erase(record)],
] as [string, NonNullable<Parameters<typeof withPdf>[2]>][])('a PDF that is %s while the model looks something up goes with no further request', async (_, meanwhile) => {
  const { calls, events } = await withPdf('google', [() => asks('google', [search('Ines Vale')], 1), () => says('google', 'Never.')], meanwhile);
  expect(code(events)).not.toBe('done');
  expect(calls).toHaveLength(1);
}, 60_000);

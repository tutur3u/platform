import { expect, test } from 'bun:test';
import { compareOpening, isLocal, middle, MOST, type OpeningProvider, REQUESTS } from './eval/opening-run';
import { wire, WIRE } from './fixtures/answer-wire';
import { canaryKey, withoutOllamaChat } from './helpers';

/** Words that both questions about all projects and the large one have, in either language. */
const first = 'all our projects\ntất cả các dự án\nLantern Quay';

/** A pretend provider that gives the first message to the request without records, and the same answer to every other. */
function pretend(provider: OpeningProvider, opening = first) {
  const bodies: string[] = [];
  return { bodies, fetch: async (input: unknown, init?: RequestInit) => {
    const { pathname } = new URL(String(input instanceof Request ? input.url : input));
    if (isLocal(provider) && !String(init?.body ?? '').includes('"messages"')) return Response.json(pathname === '/v1/models' ? { object: 'list', data: [{ id: WIRE[provider]!.model, object: 'model' }] } : { models: [{ name: WIRE[provider]!.model, model: WIRE[provider]!.model }] });
    bodies.push(String(init?.body));
    const reply = wire(provider);
    reply.start(); reply.say(bodies.at(-1)!.includes('Name what has to be looked up for it') ? opening : 'I cannot find that.'); reply.end();
    return reply.response();
  } };
}

test.each(['google', 'openai', 'anthropic', 'ollama'] as OpeningProvider[])('asks each question with and without the first message, within the limit (%s)', async (provider) => {
  const { bodies, fetch } = pretend(provider);
  const lines: string[] = [];
  const key = isLocal(provider) ? undefined : canaryKey();
  const { answers, requests } = await compareOpening({ provider, model: WIRE[provider]!.model, key, fetch: isLocal(provider) ? withoutOllamaChat(fetch) : fetch, log: (line) => lines.push(line) });
  expect(answers.map(({ error }) => error)).toEqual(Array(18).fill(undefined));
  // Each question three times in each way, and each way as often first as it can be.
  expect(answers.map(({ way }) => way === 'after' ? 'a' : 'b').join('')).toBe('abbaab'.concat('baabba', 'abbaab'));
  expect(answers.every(({ way, requests }) => requests === (way === 'after' ? 2 : 1))).toBe(true);
  expect(requests).toBe(27);
  expect(requests).toBeLessThanOrEqual(REQUESTS);
  expect(bodies).toHaveLength(requests);
  expect(answers.filter(({ way }) => way === 'before').some(({ opening }) => opening)).toBe(false);
  expect(answers[0]!.records).toBeGreaterThan(5);
  expect(answers.filter(({ way }) => way === 'after').map(({ wrote }) => wrote)).toEqual(Array(9).fill(first));
  if (key) expect(lines.join('\n') + bodies.join('\n')).not.toContain(key);
});

test('says why a first message was not shown', async () => {
  const { fetch } = pretend('openai', 'I found nothing about it.');
  const { answers } = await compareOpening({ provider: 'openai', model: WIRE.openai!.model, key: canaryKey(), rounds: 1, fetch });
  expect(answers.filter(({ way }) => way === 'after').map(({ fate }) => fate)).toEqual(Array(3).fill(expect.stringContaining('held back: not in the question')));
});

test('it stops before a question that could go over the limit, and never takes more than the most', async () => {
  const { bodies, fetch } = pretend('google');
  const lines: string[] = [];
  const { answers } = await compareOpening({ provider: 'google', model: 'gemini-helium', key: canaryKey(), fetch, requests: 12, log: (line) => lines.push(line) });
  // Two pairs of three requests each leave less than a third one can take.
  expect(answers).toHaveLength(4);
  expect(bodies).toHaveLength(6);
  expect(lines.join('\n')).toContain('12 requests is the limit');
  expect(MOST).toBe(80);
  expect([middle([3, undefined, 1, 2]), middle([4, 1]), middle([undefined])]).toEqual([2, 3, undefined]);
});

test('the large project fills what one question can read, with every delay in it', async () => {
  const { bodies, fetch } = pretend('google');
  const { answers, requests } = await compareOpening({ provider: 'google', model: 'gemini-helium', key: canaryKey(), fetch, rounds: 1, large: true });
  expect(answers.map(({ error }) => error)).toEqual(Array(4).fill(undefined));
  expect(requests).toBe(6);
  const read = answers.map(({ records }) => records!);
  const delays = bodies.map((body) => new Set([...body.matchAll(/Delay: ([^,]+),/g)].map(([, cause]) => cause)).size);
  console.log(JSON.stringify({ read, letters: bodies.map((body) => body.length), delays }));
  // The two requests for a first message hold no record.
  expect(delays.filter((count) => count === 0)).toHaveLength(2);
  expect(delays.filter((count) => count === 8)).toHaveLength(4);
  // No list of models comes with public Lumen, so the lookups that a model may use are not in here.
  expect(bodies.filter((body) => body.length > 44_000)).toHaveLength(4);
  expect(Math.min(...read)).toBeGreaterThanOrEqual(25);
});

test('a refused key ends it after the first question', async () => {
  let calls = 0;
  await expect(compareOpening({ provider: 'google', model: 'gemini-helium', key: canaryKey(), fetch: async () => { calls += 1; return Response.json({ error: { message: 'no' } }, { status: 401 }); } })).rejects.toThrow('The first question failed');
  expect(calls).toBeLessThanOrEqual(2);
});

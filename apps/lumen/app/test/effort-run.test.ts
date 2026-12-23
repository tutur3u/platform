import { describe, expect, test } from 'bun:test';
import { compareEffort, type EffortProvider, REQUESTS, summary } from './eval/effort-run';
import { wire, WIRE } from './fixtures/answer-wire';
import { canaryKey } from './helpers';

/** A pretend provider that answers every question the same way. */
function pretend(provider: EffortProvider) {
  const bodies: string[] = [];
  return { bodies, fetch: async (_: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body));
    const reply = wire(provider);
    reply.start(); reply.say('I cannot find that.'); reply.end();
    return reply.response();
  } };
}

describe('the comparison of little thinking with the default', () => {
  test.each(Object.keys(REQUESTS) as EffortProvider[])('sends the same question both ways and no more than allowed (%s)', async (provider) => {
    const { bodies, fetch } = pretend(provider);
    const lines: string[] = [];
    const key = canaryKey();
    const { answers, requests } = await compareEffort({ provider, model: WIRE[provider]!.model, key, fetch, log: (line) => lines.push(line) });
    expect([requests, bodies.length, answers.length]).toEqual([REQUESTS[provider], REQUESTS[provider], REQUESTS[provider]]);
    expect(answers.filter(({ error }) => error)).toEqual([]);
    expect(bodies.map((body) => body.includes('"low"'))).toEqual(answers.map(({ way }) => way === 'little'));
    for (let at = 0; at < answers.length; at += 2) expect(answers[at]!.id).toBe(answers[at + 1]!.id);
    expect(summary(answers, 'little').right).toBe(summary(answers, 'default').right);
    expect(lines.join('\n') + bodies.join('\n')).not.toContain(key);
  });

  test('sends nothing for a model that is not asked for little thinking, and stops when the first question fails', async () => {
    const { bodies, fetch } = pretend('google');
    await expect(compareEffort({ provider: 'google', model: 'gemini-3.5-flash-lite', key: canaryKey(), fetch })).rejects.toThrow('nothing to compare');
    expect(bodies).toEqual([]);
    let calls = 0;
    await expect(compareEffort({ provider: 'google', model: 'gemini-helium', key: canaryKey(), fetch: async () => { calls += 1; return Response.json({ error: { message: 'no' } }, { status: 401 }); } })).rejects.toThrow('The first question failed');
    expect(calls).toBe(1);
  });
});

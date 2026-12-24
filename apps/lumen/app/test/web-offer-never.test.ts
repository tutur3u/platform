// Where the card that offers the web must never come: a model on this computer, a project that stays here, and a spoken talk. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { chatLookups } from '../src/lookups/chat';
import { settingValues } from '../src/settings';
import { OFFER_RULE, OFFER_TOOL } from '../src/web/offer';
import { closeAll, open, PRICED, WIRE } from './fixtures/answer-wire';
import { cleanUp as cleanTown, town } from './fixtures/lookup-town';
import { says, spoken } from './fixtures/lookup-wire';
import { call, cleanUp as cleanTalk, workshop } from './fixtures/talk-call';

afterEach(() => { closeAll(); cleanTown(); cleanTalk(); });

const QUESTION = 'Search the internet: what do lighthouse lanterns cost today?';
const ALL = { kind: 'all' } as const;

describe('a model on this computer', () => {
  // The second one shows that the same question does reach the lookups with a service on the internet.
  test.each([['ollama', []], ['google', ['google']]] as const)('%s: who asks for the lookups', async (provider, expected) => {
    const own = await open(provider, () => says(provider, 'I do not know.'));
    const asked: string[] = [];
    own.app.generation.lookups = (name) => { asked.push(name); return undefined; };
    await (await own.send('standard', { question: QUESTION, typed: true })).until();
    expect(asked).toEqual([...expected]);
    expect(own.calls).toHaveLength(1);
    expect(spoken(own.calls[0]!.body)).not.toContain(OFFER_TOOL.name);
    expect((await own.detail()).turns.at(-1)!.activity!.webOffer).toBeUndefined();
  });

  test('is not offered it either when the list says that it can use tools', async () => {
    const { store } = await town('google', [], { asShipped: true });
    const models = [{ ...PRICED[0]!, id: 'ollama/small', provider: 'ollama' as never, model: 'small', capabilities: ['tool-use'] }, { ...PRICED[2]!, capabilities: ['tool-use'] }];
    const access = { on: false, fits: () => true } as never;
    const lookups = (tried?: string[]) => chatLookups(store, { get: () => ({ models }) }, undefined, undefined, tried, access);
    expect(lookups()('google', PRICED[2]!.model, ALL)!.offers).toBe(true);
    expect(lookups()('ollama', 'small', ALL)).toBeUndefined();
    expect(lookups(['ollama'])('ollama', 'small', ALL)!.offers).toBe(false);
  });
});

test.each(['openai', 'anthropic', 'google'])('a project that stays on this computer: %s', async (provider) => {
  const own = await town(provider, [() => says(provider, 'I do not know.')], { asShipped: true });
  const start = () => own.app.generation.lookups!(provider, WIRE[provider]!.model, ALL)!;
  const here = (on: boolean) => own.request('/api/ai-scope', { here: on }, 'PUT');
  expect(start().offers).toBe(true);
  expect(start().rules).toContain(OFFER_RULE);
  await here(true);
  expect(start().offers).toBe(false);
  expect(start().rules).not.toContain(OFFER_RULE);
  // Nor does the question leave.
  const chat = await own.open();
  await own.ask(chat, QUESTION, undefined, { typed: true }).catch(() => {});
  expect(own.calls).toEqual([]);
  expect((await own.detail(chat)).turns.filter(({ activity }) => activity?.webOffer)).toEqual([]);
  await here(false);
  expect(start().offers).toBe(true);
});

test('a talk: Gemini has no such tool, and calling it all the same does nothing', async () => {
  const own = workshop();
  const made = await call(own);
  const { tools } = made.google.calls[0]!;
  expect(tools.map(({ name }) => name)).toContain('search_records');
  expect(JSON.stringify(made.google.calls[0])).not.toContain(OFFER_TOOL.name);
  made.google.speak('user', QUESTION);
  expect((await made.look(OFFER_TOOL.name)).failed).toBe(true);
  made.google.speak('model', 'I cannot search the internet here.');
  made.google.say({ type: 'idle' });
  await made.until(() => made.turns().length === 1);
  expect(made.turns()[0]!.activity?.webOffer).toBeUndefined();
  expect(settingValues(own.store)['web.enabled']).not.toBe(true);
});

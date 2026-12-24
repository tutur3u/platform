// A first try that got no answer has still left Lumen. When the second one is stopped, "nothing was sent" would be
// untrue, so it is counted. Pretend providers, a stand-in keychain and invented keys only.
import { afterEach, describe, expect, test } from 'bun:test';
import type { Guidance } from '../src/guidance/types';
import { NO_MODEL } from '../src/local-ai/catalog';
import type { FinderStatus } from '../src/review/types';
import { dispatch } from '../src/server/router';
import { closeAll, open, settled, wire, WIRE } from './fixtures/answer-wire';

afterEach(closeAll);
type Opened = Awaited<ReturnType<typeof open>>;
type Change = (opened: Opened) => unknown;
const ADVICE = '{"next":[],"know":[],"questions":["What is left?"]}';
const RECORDS = '{"records":[{"title":"A","body":"B","tags":"c"}]}';
const call = <T>({ app }: Opened, method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://lumen.test${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const willow = ({ app }: Opened) => (app.db.query("SELECT id FROM records WHERE data LIKE '%Willow%'").get() as { id: string }).id;
const erase: Change = async (opened) => {
  const path = `/api/records/${willow(opened)}/erase`;
  await call(opened, 'POST', path, { token: (await call<{ token: string }>(opened, 'GET', path)).token, confirm: true });
};
const none = (task: string): Change => ({ app }) => app.store.setSetting(`default.${task}.provider`, NO_MODEL);
const refused = (error: object, status = 400) => Response.json({ error }, { status });
/** The words of a suggestion. A server on this computer gives them as a stream. */
const says = (provider: string, text: string) => {
  if (provider !== 'ollama') return Response.json(WIRE[provider]!.whole(text));
  const pretend = wire(provider);
  if (text) pretend.say(text);
  pretend.end();
  return pretend.response();
};
/** A server that does not answer the first try, with `change` before it says so. */
async function twice(provider: string, first: () => Response, second: () => Response, change: Change) {
  let opened!: Opened;
  opened = await open(provider, async (_init, tries) => { if (tries > 1) return second(); await change(opened); return first(); });
  for (const task of ['ask', 'generate']) { opened.app.store.setSetting(`default.${task}.provider`, provider); opened.app.store.setSetting(`default.${task}.model`, WIRE[provider]!.model); }
  return opened;
}
const used = ({ app }: Opened) => app.mind.status().ai.usedToday;
const read = async (opened: Opened, id: string) => (await call<Guidance>(opened, 'GET', `/api/records/${id}/guidance`)).ai!;
async function suggest(opened: Opened, id: string, auto = false) {
  const { model } = await read(opened, id);
  await call(opened, 'POST', `/api/records/${id}/guidance/generate`, { locale: 'en', provider: model!.provider, model: model!.model, place: model!.place, ...(auto && { auto }) });
}
async function finished(opened: Opened, id: string) {
  for (let turn = 0; turn < 400; turn += 1) { const ai = await read(opened, id); if (!ai.working) return ai; await Bun.sleep(5); }
  throw new Error('Still working');
}

describe('a suggestion asked for twice', () => {
  test.each([
    ['a service that refuses the lower effort', 'openai', () => refused({ message: 'no' })],
    ['a model here that writes nothing', 'ollama', () => says('ollama', '')],
  ] as const)('%s', async (_name, provider, first) => {
    for (const [change, tries, error] of [[() => {}, 2, null], [erase, 1, 'reply_stopped']] as [Change, number, string | null][]) {
      const opened = await twice(provider, first, () => says(provider, ADVICE), change);
      // The record that is deleted is another one, so this one can still say what happened.
      const id = opened.app.store.createRecords('default-notes', [{ title: 'Harbour library', body: 'Kofi pays for the opening.' }])[0]!.id;
      await suggest(opened, id);
      expect((await finished(opened, id)).error).toBe(error);
      expect([opened.calls.length, used(opened)]).toEqual([tries, 1]);
      expect(opened.usage()).toMatchObject([{ error }]);
    }
  }, 20_000);
});

test('a search for connections does not fail, and the next one reads the records that are left', async () => {
  const opened = await twice('openai', () => refused({ message: 'no' }), () => says('openai', '{"suggestions":[]}'), erase);
  opened.app.store.createRecords('default-notes', [{ title: 'Harbour library', body: 'Kofi pays for the opening.' }]);
  const search = async () => {
    await call(opened, 'POST', '/api/graph/suggest', { provider: 'openai', model: WIRE.openai!.model });
    await opened.app.mind.finder.finished();
    return (await call<FinderStatus>(opened, 'GET', '/api/graph/suggest')).last;
  };
  // What was sent together with the deleted record is still unread, and the first try may have cost something.
  expect(await search()).toMatchObject({ outcome: 'done', error: null, left: 2, unpriced: 1 });
  expect(await search()).toMatchObject({ outcome: 'done', error: null, total: 1, left: 0 });
  expect(opened.calls.map(({ body }) => JSON.stringify(body).includes('Willow'))).toEqual([true, false]);
  expect(opened.usage()).toMatchObject([{ error: 'reply_stopped' }, { error: null }]);
}, 20_000);

describe('a server that does not stream', () => {
  const cases = [['openai', () => refused({ param: 'stream', message: 'no' })], ['ollama', () => refused({ message: 'no' }, 405)]] as const;

  test.each(cases)('an answer from %s', async (provider, first) => {
    for (const [change, tries, end] of [[() => {}, 2, ['done']], [erase, 1, ['answer_erased']], [none('ask'), 1, ['reply_stopped', 'answer_turned_off']]] as [Change, number, string[]][]) {
      const opened = await twice(provider, first, () => Response.json(WIRE[provider]!.whole('A willow')), change);
      const last = (await (await opened.send()).until()).at(-1)!;
      expect(end).toContain(last.type === 'error' ? last.code : last.type);
      expect([opened.calls.length, opened.usage().length]).toEqual([tries, 1]);
    }
  }, 20_000);

  test.each(cases)('records from %s', async (provider, first) => {
    for (const [change, tries, end] of [[() => {}, 2, 'done'], [none('generate'), 1, 'reply_stopped']] as [Change, number, string][]) {
      const opened = await twice(provider, first, () => Response.json(WIRE[provider]!.whole(RECORDS)), change);
      const reply = await call<Response>(opened, 'POST', '/api/collections/default-notes/generate/stream', { provider, model: WIRE[provider]!.model, instruction: 'x', count: 1 });
      const last = JSON.parse((await reply.text()).trim().split('\n').at(-1)!) as { type: string; code?: string };
      expect([opened.calls.length, last.code ?? last.type, opened.usage().length]).toEqual([tries, end, 1]);
    }
  }, 20_000);
});

describe('background AI turned off or paused while a suggestion is written', () => {
  const start = async (provider: string, auto: boolean) => {
    let answer!: () => void;
    // Ends as a real connection does when it is given up.
    const opened = await open(provider, ({ signal }) => new Promise((resolve, reject) => {
      answer = () => resolve(Response.json(WIRE[provider]!.whole(ADVICE)));
      signal!.addEventListener('abort', () => reject(signal!.reason));
    }));
    opened.app.store.setSetting('default.ask.provider', provider);
    opened.app.store.setSetting('default.ask.model', WIRE[provider]!.model);
    // Nothing runs by itself before the key was used once.
    if (provider !== 'ollama') await opened.app.secrets.get(provider);
    opened.app.mind.configure({ ai: true });
    const id = willow(opened);
    expect((await read(opened, id)).auto).toBe(true);
    await suggest(opened, id, auto);
    await settled(() => opened.calls.length === 1);
    return { opened, id, answer, signal: opened.calls[0]!.signal };
  };
  test.each([
    ['openai', { ai: false }, { ai: true }, 1], ['ollama', { ai: false }, { ai: true }, 0], ['ollama', { running: false }, { running: true }, 0],
  ] as const)('one that %s writes by itself stops: %p', async (provider, off, on, counted) => {
    const { opened, id, signal } = await start(provider, true);
    expect(signal.aborted).toBe(false);
    await call(opened, 'PUT', '/api/mind/settings', off);
    // Turned on again at once: what was stopped stays stopped.
    await call(opened, 'PUT', '/api/mind/settings', on);
    expect(signal.aborted).toBe(true);
    // It is no problem to show, and the record can be read again. A service may still charge for the first one.
    expect(await finished(opened, id)).toMatchObject({ working: false, error: null, result: null, auto: true });
    expect([opened.calls.length, used(opened)]).toEqual([1, counted]);
  }, 20_000);

  test('one the person asked for goes on', async () => {
    const { opened, id, answer, signal } = await start('openai', false);
    await call(opened, 'PUT', '/api/mind/settings', { ai: false, running: false });
    expect(signal.aborted).toBe(false);
    answer();
    const { error, result } = await finished(opened, id);
    expect([error, result?.questions, used(opened)]).toEqual([null, ['What is left?'], 1]);
  }, 20_000);
});

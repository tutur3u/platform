// What happens to an answer that is being written, thinking included, when its model is turned off or its key removed.
// Pretend providers, a stand-in keychain and invented keys only.
import { afterEach, describe, expect, test } from 'bun:test';
import { NO_MODEL } from '../src/local-ai/catalog';
import { closeAll, type Event, has, open, settled, wire, WIRE } from './fixtures/answer-wire';
import { canaryKey } from './helpers';

afterEach(closeAll);

const thoughts = (events: Event[]) => events.flatMap((event) => event.type === 'thinking' ? [event.text] : []).join('');
const summary = (deltas: string[]) => [
  { type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } },
  { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 't' } },
  { type: 'response.reasoning_summary_part.added', item_id: 't', output_index: 0, summary_index: 0 },
  ...deltas.map((delta) => ({ type: 'response.reasoning_summary_text.delta', item_id: 't', output_index: 0, summary_index: 0, delta })),
];
const thought = (reasoning: string) => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', reasoning }, finish_reason: null }] });
type Opened = Awaited<ReturnType<typeof open>>;

/** Ask is set to the model, which has sent some of its thinking and stays silent after that. */
async function thinking(provider: string) {
  const first = wire(provider), second = wire(provider);
  const opened = await open(provider, (_, call) => (call === 1 ? first : second).response());
  opened.app.store.setSetting('default.ask.provider', provider);
  opened.app.store.setSetting('default.ask.model', WIRE[provider]!.model);
  const reply = await opened.send('summary');
  for (const event of provider === 'ollama' ? [thought('Private thought so far ')] : summary(['Private thought ', 'so far '])) first.raw(event);
  await reply.until((events) => thoughts(events).includes('thought'));
  return { ...opened, reply, first, second };
}

/** OpenAI ends the thinking before its answer begins. */
function answers({ first }: { first: ReturnType<typeof wire> }) {
  first.raw({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 't' } });
  first.raw({ type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'm' } });
}

const none = ({ app }: Opened) => app.store.setSetting('default.ask.provider', NO_MODEL);
const STOPS: [name: string, provider: string, change: (opened: Opened) => unknown][] = [
  ['None is saved, cloud model', 'openai', none],
  ['None is saved, model on this computer', 'ollama', none],
  ['its key is removed', 'openai', ({ app }) => app.secrets.delete('openai')],
];

describe('while the model is thinking', () => {
  test.each(STOPS)('%s: the answer stops, although nothing more arrives', async (_name, provider, change) => {
    const opened = await thinking(provider);
    const { reply, calls, detail, stored, usage, app } = opened;
    await change(opened);
    const events = await reply.until();
    expect(events.at(-1)).toEqual({ type: 'error', code: 'answer_turned_off' });
    await settled(() => calls[0]!.signal.aborted);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.signal.aborted).toBe(true);
    // The request had left, so it is counted. Nothing of the answer or the thinking is kept.
    expect(usage()).toMatchObject([{ error: 'answer_turned_off' }]);
    expect((await detail()).turns).toEqual([]);
    expect(stored()).not.toContain('Private thought');
    expect((app.generation as unknown as { places: { busy: boolean } }).places.busy).toBe(false);
  });

  const GOES_ON: [name: string, change: (opened: Opened) => unknown][] = [
    ['another model is chosen', ({ app }) => app.store.setSetting('default.ask.model', 'gpt-other')],
    ['its key is replaced', ({ app }) => app.secrets.set('openai', canaryKey())],
    ['None is saved for Generate', ({ app }) => app.store.setSetting('default.generate.provider', NO_MODEL)],
  ];
  test.each(GOES_ON)('%s: the answer goes on', async (_name, change) => {
    const opened = await thinking('openai');
    await change(opened);
    await Bun.sleep(700);
    answers(opened);
    opened.first.say('It is a willow');
    opened.first.end();
    expect((await opened.reply.until()).at(-1)?.type).toBe('done');
    expect((await opened.detail()).turns[0]).toMatchObject({ answer: 'It is a willow', activity: { thinking: { text: 'Private thought so far ' } } });
  });
});

test('an answer whose words are already arriving stops too', async () => {
  const opened = await thinking('openai');
  answers(opened);
  opened.first.say('It is a wil ');
  await opened.reply.until(has('It is'));
  none(opened);
  expect((await opened.reply.until()).at(-1)).toEqual({ type: 'error', code: 'answer_turned_off' });
  expect((await opened.detail()).turns).toEqual([]);
});

test('a chat asked with its own model while Ask was already off is answered', async () => {
  const pretend = wire('openai');
  const { app, send } = await open('openai', () => pretend.response());
  app.store.setSetting('default.ask.provider', NO_MODEL);
  const reply = await send();
  await Bun.sleep(700);
  pretend.start();
  pretend.say('It is a willow');
  pretend.end();
  expect((await reply.until()).at(-1)?.type).toBe('done');
});

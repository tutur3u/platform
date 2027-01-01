import assert from 'node:assert/strict';
import test from 'node:test';
import type { ValChat } from '../src/main/val/actions.ts';
import { startEngine } from '../src/main/lumen/engine.ts';
import { aChatApp } from './chat-help.ts';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

test(
  'real engine: an answer of Val is still there after a restart, and the next question carries it',
  {
    skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
    timeout: 240_000,
  },
  async (t) => {
    const asked: Parameters<ValChat['ask']>[0][] = [];
    // Nothing goes to the real service, and no key is in use.
    const val: ValChat = {
      models: () => ['one'],
      async ask(question, _current, _stop, write) {
        asked.push(question);
        write('At');
        return { kind: 'text', text: `At ${asked.length + 5}.` };
      },
    };
    const folder = aFolder(t);
    const start = async () => {
      const engine = await startEngine({
        ...{ folder, program: REAL_ENGINE ?? '' },
        ...{ keychain: false, offline: true },
      });
      t.after(() => engine.stop());
      const session = await engine.ready;
      const app = await aChatApp(t, { val });
      app.now.engine = session;
      const value = async (name: string, values: object = {}) => {
        const answer = await app.call(name, values);
        assert.ok(
          answer && 'value' in answer,
          `${name}: ${JSON.stringify(answer)}`
        );
        return answer.value as any;
      };
      const ask = async (values: object) => {
        app.now.clicks = 1;
        const answer = await value('ask', { locale: 'en', ...values });
        assert.ok(answer.run, JSON.stringify(answer));
        let far = { change: 0, state: 'waiting' };
        while (far.state === 'waiting' || far.state === 'writing')
          far = await value('next', { run: answer.run, after: far.change });
        assert.equal(far.state, 'done', JSON.stringify(far));
        return answer;
      };
      return { engine, value, ask };
    };
    const picked = { provider: 'rmit-val', model: 'one', place: 'cloud' };
    const shown = (turns: any[]) =>
      turns.map(({ question, answer, provider }) =>
        Array.of(question, answer, provider)
      );

    const first = await start();
    // As long as Val takes, with keys in it. They are saved as other, longer words.
    const question =
      `${'https://example.com/?token=a '.repeat(600)}When?`.padEnd(20_000, '!');
    const { chat } = await first.ask({ first: true, question, picked });
    const saved = question.replaceAll('token=a', 'token=[redacted]');
    assert.ok(question.length === 20_000 && saved.length > 25_000);
    const kept = [[saved, 'At 6.', 'rmit-val']];
    assert.deepEqual(shown((await first.value('chat', { chat })).turns), kept);
    await first.engine.stop();

    const second = await start();
    const { seen, turns, thread } = await second.value('chat', { chat });
    assert.deepEqual(shown(turns), kept);
    assert.deepEqual([thread.provider, thread.model], ['rmit-val', 'one']);
    await second.ask({
      ...{ chat, seen, resolve: true, picked: null },
      question: 'And on Sunday?',
    });
    assert.deepEqual(asked[1], {
      model: 'one',
      text: 'And on Sunday?',
      history: [{ question: saved, answer: 'At 6.' }],
    });
    assert.deepEqual(shown((await second.value('chat', { chat })).turns), [
      ...kept,
      ['And on Sunday?', 'At 7.', 'rmit-val'],
    ]);
  }
);

// A readiness check that hangs (a keychain read waiting for an answer) cannot be
// cancelled, and every reaction attached to it stays until it settles. The
// provider list is polled for as long as the check hangs, so each poll must not
// attach another waiter: the check gets one bounded wait, and once that wait has
// expired every later poll is answered from it.
import { expect, test } from 'bun:test';
import type { Store } from '../src/db/store';
import { GenerationService } from '../src/generate/service';
import type { Generator } from '../src/generate/types';

/** A promise that counts the reactions attached to it and to every promise derived from it. */
function countingPromises() {
  const counter = { reactions: 0 };
  class Counted<T> extends Promise<T> {
    override then<A = T, B = never>(
      onFulfilled?: ((value: T) => A | PromiseLike<A>) | null,
      onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null
    ): Promise<A | B> {
      counter.reactions += 1;
      return super.then(onFulfilled, onRejected);
    }
  }
  return { Counted, counter };
}

/** A generator whose readiness check hangs until released, counting what waits on it. */
function hungGenerator() {
  const { Counted, counter } = countingPromises();
  let release = (_ready: boolean) => {};
  let checks = 0;
  const mode = { hang: true };
  const generator: Generator = {
    id: 'hung',
    label: 'Hung',
    defaultModel: '',
    ready: () => {
      checks += 1;
      if (!mode.hang) return Promise.resolve(true);
      return new Counted<boolean>((resolve) => {
        release = resolve;
      });
    },
    generate: async () => [],
  };
  return { generator, counter, mode, checks: () => checks, release: (ready: boolean) => release(ready) };
}

const service = (generator: Generator) => new GenerationService({} as Store, [generator], { readyCheckMs: 20 });
const state = async (generation: GenerationService) => {
  const [provider] = await generation.providers();
  return { ready: provider?.ready, checking: provider?.checking };
};

test('polls after the bounded wait expired attach no waiter to the hung check', async () => {
  const hung = hungGenerator();
  const generation = service(hung.generator);
  expect(await state(generation)).toEqual({ ready: false, checking: true });
  const attached = hung.counter.reactions;
  for (let poll = 0; poll < 50; poll += 1) {
    expect(await state(generation)).toEqual({ ready: false, checking: true });
  }
  expect(hung.counter.reactions).toBe(attached);
  expect(hung.checks()).toBe(1);
  hung.release(true);
});

test('polls that arrive while the first bounded wait runs share it, attaching nothing more', async () => {
  const alone = hungGenerator();
  const once = service(alone.generator);
  await state(once);
  const together = hungGenerator();
  const many = service(together.generator);
  const answers = await Promise.all(Array.from({ length: 20 }, () => state(many)));
  for (const answer of answers) expect(answer).toEqual({ ready: false, checking: true });
  expect(together.counter.reactions).toBe(alone.counter.reactions);
  expect(together.checks()).toBe(1);
  alone.release(true);
  together.release(true);
});

test('once the hung check settles, the next poll starts a new check and reports its answer', async () => {
  const hung = hungGenerator();
  const generation = service(hung.generator);
  expect(await state(generation)).toEqual({ ready: false, checking: true });
  hung.mode.hang = false;
  hung.release(true);
  await Bun.sleep(5);
  expect(await state(generation)).toEqual({ ready: true, checking: false });
  expect(hung.checks()).toBe(2);
});

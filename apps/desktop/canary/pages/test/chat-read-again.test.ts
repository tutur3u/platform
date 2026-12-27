import { expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { chatKeys, chatsQuery, modelsQuery } from '../src/ui/routes/chat/calls';
import { readFailedAgain } from '../src/ui/routes/chat/read-again';

/** A store with some reads on screen, and what they were asked for. */
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const reads: string[] = [];
  const failing = new Set<string>();
  const ends: (() => void)[] = [];
  let change: (() => void) | undefined;
  const stop = readFailedAgain(client, (run) => {
    change = run;
    return () => {
      change = undefined;
    };
  });
  return {
    client,
    reads,
    failing,
    show(name: string, queryKey: readonly unknown[]) {
      const one = new QueryObserver<string>(client, {
        queryKey,
        queryFn: async () => {
          reads.push(name);
          if (failing.has(name)) throw new Error('locked');
          return name;
        },
      });
      const end = one.subscribe(() => {});
      ends.push(end);
      return { end, now: () => one.getCurrentResult() };
    },
    change: () => change?.(),
    isWatched: () => change !== undefined,
    close() {
      stop();
      for (const end of ends) end();
      client.clear();
    },
  };
}

test('what a lock cut off is read again once the app is open', async () => {
  const chat = setup();
  chat.failing.add('list').add('chat');
  const list = chat.show('list', chatsQuery('').queryKey);
  const open = chat.show('chat', chatKeys.chat('bread'));
  await Bun.sleep(5);
  expect(list.now().status).toBe('error');
  expect(open.now().status).toBe('error');
  chat.failing.clear();
  chat.change();
  await Bun.sleep(5);
  expect(list.now().data).toBe('list');
  expect(open.now().data).toBe('chat');
  expect(chat.reads).toEqual(['list', 'chat', 'list', 'chat']);
  // Other news use the same signal, and nothing is missing any more.
  chat.change();
  await Bun.sleep(5);
  expect(chat.reads).toHaveLength(4);
  chat.close();
});

test('nothing else is read: what is there, what nobody sees, the models', async () => {
  const chat = setup();
  chat.failing.add('gone').add('models').add('other');
  chat.show('list', chatsQuery('').queryKey);
  chat.show('gone', chatKeys.chat('gone'));
  chat.show('models', modelsQuery.queryKey);
  chat.show('other', ['another-page']);
  await Bun.sleep(5);
  chat.reads.length = 0;
  chat.change();
  await Bun.sleep(5);
  expect(chat.reads).toEqual(['gone']);
  chat.close();
});

test('a chat that was left is not read again, and leaving Chat ends the watch', async () => {
  const chat = setup();
  chat.failing.add('left');
  const left = chat.show('left', chatKeys.chat('left'));
  await Bun.sleep(5);
  left.end();
  chat.change();
  await Bun.sleep(5);
  expect(chat.reads).toEqual(['left']);
  expect(chat.isWatched()).toBe(true);
  chat.close();
  expect(chat.isWatched()).toBe(false);
});

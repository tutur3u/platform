import { expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { chatKeys, modelsQuery, preferredQuery } from '../src/ui/routes/chat/calls';
import { firstChoice } from '../src/ui/routes/chat/choose';
import { watchModels } from '../src/ui/routes/chat/model-news';
import type { Model, Models } from '../src/ui/routes/chat/types';

const local: Model = {
  provider: 'ollama',
  label: 'Ollama',
  model: 'small',
  place: 'device',
};
const online: Model = {
  provider: 'example',
  label: 'Example',
  model: 'large',
  place: 'cloud',
};
const choices = (usual: Model | null): Models => ({
  usual,
  models: [local, online],
  more: [],
  search: { place: 'device' },
});

function setup(read: () => Promise<Models>, cached?: Models) {
  const client = new QueryClient();
  if (cached) client.setQueryData(['chat-page', 'preferred'], cached);
  const list = new QueryObserver(client, { queryKey: preferredQuery.queryKey, queryFn: read, staleTime: Infinity });
  const unsubscribe = list.subscribe(() => {});
  const page = Object.assign(new EventTarget(), { hidden: false });
  let change: (() => void) | undefined;
  const stop = watchModels(
    client,
    page,
    (run) => {
      change = run;
      return () => {
        change = undefined;
      };
    },
    0
  );
  return {
    client,
    page,
    change: () => change?.(),
    data: () => list.getCurrentResult().data,
    close() {
      stop();
      unsubscribe();
      client.clear();
    },
  };
}

test('changes behind Settings refresh just the models once on return', async () => {
  let reads = 0;
  const chat = setup(async () => {
    reads += 1;
    return choices(online);
  }, choices(null));
  const key = chatKeys.chat('bread');
  chat.client.setQueryData(key, { title: 'Bread' });
  chat.page.hidden = true;
  chat.change();
  chat.change();
  await Bun.sleep(5);
  expect(reads).toBe(0);
  chat.page.hidden = false;
  chat.page.dispatchEvent(new Event('visibilitychange'));
  await Bun.sleep(5);
  expect(reads).toBe(1);
  expect(firstChoice(chat.data(), null, undefined)).toEqual(online);
  expect(firstChoice(chat.data(), local, undefined)).toEqual(local);
  expect(firstChoice(chat.data(), null, local)).toEqual(local);
  expect(chat.client.getQueryState(key)?.isInvalidated).toBe(false);
  chat.change();
  chat.close();
  await Bun.sleep(5);
  expect(reads).toBe(1);
});

test('a late first read cannot undo a key or preference change', async () => {
  const slow = Promise.withResolvers<Models>();
  let reads = 0;
  const chat = setup(async () =>
    ++reads === 1 ? slow.promise : choices(null)
  );
  chat.change();
  await Bun.sleep(5);
  expect(reads).toBe(2);
  slow.resolve(choices(online));
  await slow.promise;
  await Bun.sleep(5);
  expect(firstChoice(chat.data(), null, undefined)).toEqual(local);
  chat.close();
});

test('a remounted Chat refreshes its cache without replacing a missing pick', async () => {
  const chat = setup(
    async () => ({ ...choices(null), models: [local] }),
    choices(online)
  );
  await Bun.sleep(5);
  expect(firstChoice(chat.data(), online, undefined)).toBeUndefined();
  expect(firstChoice(chat.data(), null, undefined)).toEqual(local);
  chat.close();
});

test('news and foreground changes cannot discover providers', async () => {
  const chat = setup(async () => choices(null));
  let contacts = 0;
  const discovery = new QueryObserver(chat.client, {
    ...modelsQuery,
    queryFn: async () => {
      contacts++;
      return choices(null);
    },
  });
  const unsubscribe = discovery.subscribe(() => {});
  try {
    expect(contacts).toBe(0);
    await discovery.refetch();
    chat.change();
    await Bun.sleep(20);
    expect(contacts).toBe(1);
  } finally {
    unsubscribe();
    chat.close();
  }
});

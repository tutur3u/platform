import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { settingsAt, settingsHere } from '../src/ui/app/settings/list';
import {
  askAgain,
  factsQuery,
  lockNow,
  lockQuery,
} from '../src/ui/app/settings/mac-api';

const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'window', before);
  else Reflect.deleteProperty(globalThis, 'window');
});

/** The app as Settings knows it: once locked, it refuses every question. */
function theApp(lock: { on: boolean; after: number } | null) {
  const now = { isLocked: false, lock };
  const call = async (name: string): Promise<OwnAnswer> => {
    if (now.isLocked) return { ok: false, why: 'failed' };
    if (name === 'lockNow') now.isLocked = true;
    const values: Record<string, unknown> = {
      appLock: now.lock,
      'settings.facts': { version: '1.0.1', hasLumen: true },
    };
    return { ok: true, value: values[name] ?? null };
  };
  Object.defineProperty(globalThis, 'window', {
    value: { tuturuuu: { call } },
    configurable: true,
  });
  const client = new QueryClient();
  const facts = new QueryObserver(client, factsQuery);
  const locks = new QueryObserver(client, lockQuery);
  const stops = [facts.subscribe(() => {}), locks.subscribe(() => {})];
  /** What the dialog makes of both answers. */
  const seen = () => {
    const has = {
      lumen: facts.getCurrentResult().data?.hasLumen === true,
      lock: locks.getCurrentResult().data != null,
    };
    return {
      page: settingsAt(has, 'privacy')?.id,
      list: settingsHere(has).map(({ id }) => id),
      lock: locks.getCurrentResult().data,
    };
  };
  return { client, now, seen, stop: () => stops.map((stop) => stop()) };
}

test('the page of the lock stays while the app is locked and after it', async () => {
  const { client, now, seen, stop } = theApp({ on: true, after: 5 });
  await askAgain(client);
  const known = seen();
  expect(known.page).toBe('privacy');
  expect(known.list).toContain('privacy');
  expect(known.list).not.toContain('lumen');
  // The page asks for the lock right after this click, and is refused.
  await lockNow();
  await askAgain(client);
  expect(seen()).toEqual(known);
  now.isLocked = false;
  now.lock = { on: true, after: 15 };
  await askAgain(client);
  expect(seen()).toMatchObject({ page: 'privacy', lock: { after: 15 } });
  expect(seen().list).toEqual(known.list);
  stop();
});

test('a Mac without a lock has no page for it', async () => {
  const { client, seen, stop } = theApp(null);
  await askAgain(client);
  expect(seen().lock).toBeNull();
  expect(seen().page).not.toBe('privacy');
  expect(seen().list).not.toContain('privacy');
  stop();
});

import { expect, test } from 'bun:test';
import { Settings2 } from '@tuturuuu/icons/lucide';
import type { SettingsPart, SettingsPlace } from '../src/ui/app/settings/list';
import { pageModule, preparePages } from '../src/ui/app/settings/page-module';

test('one slow or broken page cannot serialize imports or make a click load code', async () => {
  const first = Promise.withResolvers<{ default: SettingsPart }>();
  const started: string[] = [];
  const place = (id: string): SettingsPlace => ({
    id,
    group: 'tuturuuu',
    icon: Settings2,
    name: 'place.about',
    words: 'place.words.about',
    page: async () => {
      started.push(id);
      if (id === 'slow') return first.promise;
      if (id === 'broken') throw new Error('missing module');
      return { default: () => null };
    },
  });
  const ready = place('ready');
  const all = preparePages([place('slow'), place('broken'), ready]);
  expect(started).toEqual(['slow', 'broken', 'ready']);
  if (!ready.page) throw new Error('missing page');
  const module = pageModule(ready.page);
  await module;
  expect(pageModule(ready.page)).toBe(module);
  first.resolve({ default: () => null });
  expect((await all).map((result) => result.status)).toEqual([
    'fulfilled',
    'rejected',
    'fulfilled',
  ]);
  expect(started).toHaveLength(3);
});

test('only a running engine gets local reads, never from a retired session', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  const { prepareLocal } = await import('../src/ui/app/settings/start-ahead');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const asked: string[] = [];
  try {
    for (const [hasEngine, engineRunning, current] of [
      [false, false, true],
      [true, false, true],
      [true, true, false],
      [true, true, true],
    ] as const) {
      const client = new QueryClient();
      asked.length = 0;
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          tuturuuu: {
            call: async (name: string) => {
              asked.push(name);
              const values: Record<string, unknown> = {
                'settings.facts': { hasEngine, engineRunning, models: true },
                'settings.chatDisplay': false,
                'memoryPreferences.learning': { value: { mode: 'review' } },
                'memoryPreferences.use': { value: { recall: false } },
                'models.state': { value: { models: [] } },
              };
              return { ok: true, value: values[name] };
            },
          },
        },
      });
      await prepareLocal(client, () => current);
      expect(asked.sort()).toEqual(
        [
          'settings.facts',
          ...(current && hasEngine ? ['settings.chatDisplay'] : []),
          ...(current && engineRunning
            ? [
                'models.state',
                'memoryPreferences.learning',
                'memoryPreferences.use',
              ]
            : []),
        ].sort()
      );
      if (current && engineRunning) {
        expect(
          client.getQueryData(['settings-mac', 'memory-preferences'])
        ).toEqual({ mode: 'review', recall: false });
      }
      client.clear();
    }
  } finally {
    if (before) Object.defineProperty(globalThis, 'window', before);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

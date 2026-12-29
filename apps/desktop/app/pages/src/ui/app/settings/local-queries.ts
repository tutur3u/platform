import { queryOptions } from '@tanstack/react-query';
import { call } from '../../this-mac';

async function preference(name: 'learning' | 'use') {
  const result = await call('memoryPreferences.' + name);
  if (!result.ok) throw new Error();
  const { value } = result.value as {
    value?: { mode?: unknown; recall?: unknown };
  };
  if (!value) throw new Error();
  return value;
}

export const memoryQuery = queryOptions({
  queryKey: ['settings-mac', 'memory-preferences'],
  queryFn: async () => {
    const [{ mode }, { recall }] = await Promise.all([
      preference('learning'),
      preference('use'),
    ]);
    if (mode !== 'off' && mode !== 'review' && mode !== 'auto')
      throw new Error();
    if (typeof recall !== 'boolean') throw new Error();
    return { mode, recall } as const;
  },
  retry: false,
  // The Memory page can change it meanwhile.
  staleTime: 0,
});

export const activityQuery = queryOptions({
  queryKey: ['settings-mac', 'chat-display'],
  queryFn: async () => {
    const result = await call('settings.chatDisplay');
    if (!result.ok || typeof result.value !== 'boolean') throw new Error();
    return result.value;
  },
  retry: false,
  staleTime: Infinity,
});

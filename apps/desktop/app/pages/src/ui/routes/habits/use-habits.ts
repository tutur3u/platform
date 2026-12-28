import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { localDay, type Action, type Snapshot } from '../../../../../src/shared/habits';
import { call, onChange, onClear } from '../../this-mac';

import type { Layout } from '../../../../../src/shared/habit-home';


export function useHabits(home = false) {
  const day = home ? localDay(new Date()) : '';
  const key = useMemo(() => [home ? 'private-home-cards' : 'private-habits', day], [home, day]);
  const client = useQueryClient();
  const generation = useRef(0);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const query = useQuery({
    queryKey: key,
    enabled: !waiting,
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    queryFn: async () => {
      const answer = await call(home ? 'home.cards' : 'habits.read');
      if (!answer.ok) throw new Error('Unavailable');
      return answer.value as Snapshot;
    },
  });
  useLayoutEffect(() => {
    const clear = onClear(() => {
      generation.current++;
      setWaiting(true);
      setBusy(false);
      setError(false);
      client.removeQueries({ queryKey: [key[0]] });
    });
    const change = onChange(() => {
      setWaiting(false);
      void client.invalidateQueries({ queryKey: key });
    });
    return () => {
      generation.current++;
      setBusy(false);
      clear();
      change();
    };
  }, [client, key]);
  async function send(action: Action | Layout) {
    if (busy || !query.data || waiting) return false;
    const ticket = generation.current;
    setBusy(true);
    setError(false);
    const operation = !home ? 'habits.change' : Array.isArray(action) ? 'home.arrange' : 'home.log';
    const result = await call(operation, { action, revision: query.data.revision });
    if (ticket !== generation.current) return false;
    setBusy(false);
    if (result.ok) {
      void client.cancelQueries({ queryKey: key });
      client.setQueryData(key, result.value as Snapshot);
    } else {
      setError(true);
      void query.refetch();
    }
    return result.ok;
  }
  return {
    book: waiting || query.isError ? undefined : query.data?.book,
    failed: query.isError, retry: query.refetch, busy, error, send,
  };
}

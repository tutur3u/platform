import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { localDay, type Action, type Snapshot } from '../../../../../src/shared/habits';
import { call, onChange, onClear } from '../../this-mac';
import { showAnswer, shownLayout } from '../own-home/show-layout';

export function useHabits(home = false, session?: string) {
  const day = home ? localDay(new Date()) : '';
  const key = useMemo(() => [home ? 'private-home-cards' : 'private-habits', day, ...(session ? [session] : [])], [home, day, session]);
  const client = useQueryClient();
  const generation = useRef(0);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<false | 'full' | 'failed'>(false);
  const sending = useRef(false);
  const query = useQuery({
    queryKey: key,
    enabled: !waiting,
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    queryFn: async () => {
      const answer = await (home ? call('home.cards', { session }) : call('habits.read'));
      if (!answer.ok) throw new Error('Unavailable');
      return answer.value as Snapshot;
    },
  });
  useLayoutEffect(() => {
    const clear = onClear(() => {
      generation.current++;
      sending.current = false;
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
      sending.current = false;
      setBusy(false);
      clear();
      change();
    };
  }, [client, key]);
  async function send(action: Action) {
    if (sending.current || !query.data || waiting) return false;
    const ticket = generation.current;
    sending.current = true;
    setBusy(true);
    setError(false);
    const before = shownLayout(client, session);
    const sent = query.data.revision;
    const isCurrent = () => ticket === generation.current;
    const change = { action, revision: sent };
    const result = await (home ? call('home.log', { ...change, session }) : call('habits.change', change));
    if (!isCurrent()) return false;
    // The next log needs the revision that this one has made, so it waits until that is here.
    if (result.ok) await showAnswer(client, key, result.value as Snapshot, { session, before, sent, isCurrent });
    if (!isCurrent()) return false;
    sending.current = false;
    setBusy(false);
    if (!result.ok) {
      setError(result.why === 'full' ? 'full' : 'failed');
      void query.refetch();
    }
    return result.ok;
  }
  return {
    guest: !waiting && !query.isError && query.data?.guest === true,
    local: query.data?.local === true,
    other: !waiting && !query.isError && query.data?.other === true,
    book: waiting || query.isError ? undefined : query.data?.book,
    failed: query.isError, retry: query.refetch, busy, error, send,
  };
}

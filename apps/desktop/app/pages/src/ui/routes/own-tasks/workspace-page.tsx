import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useLayoutEffect, useState } from 'react';
import type { Source } from '../../../../../src/shared/places/contract';
import { textFor } from '../../../../../src/page/text';
import { useI18n } from '../../i18n';
import { OwnStore } from '../chat/own-store';
import { NotDone } from './calls';
import { previousTasks, showPreviousTasks } from './previous';
import { reasonOf } from './words';
import { TasksView } from './index';
import { openPlace } from './workspace';

/**
 * Tasks of a workspace, in the same page as those of this Mac. What was read
 * belongs to this one opening: it goes with it, so whoever signs in next never
 * sees anything of it.
 */
export function WorkspaceTasksPage({ source }: { source: Source }) {
  const [turn, setTurn] = useState(0);
  return <OwnStore key={source.place.word + turn}>
    <Opening source={source} retry={() => setTurn(n => n + 1)} />
  </OwnStore>;
}

function Opening({ source, retry }: { source: Source; retry: () => void }) {
  const client = useQueryClient();
  const { t, language } = useI18n();
  const [denied, setDenied] = useState<NotDone>();
  const [key] = useState(() => `${source.place.word} ${crypto.randomUUID()}`);
  const [isThere, setThere] = useState(false);
  const { data } = useQuery({
    queryKey: ['previous-tasks', key],
    queryFn: ({ signal }) => previousTasks(source, signal),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  useLayoutEffect(() => {
    if (data === undefined || denied) return;
    let active = true;
    const close = openPlace(client, key, {
      ...source,
      async list(...args) {
        const result = await source.list(...args);
        if (active && result.is === 'closed' &&
            (result.why === 'sign-in' || result.why === 'no-access'))
          setDenied(new NotDone(result.why));
        if (active && result.is === 'gone') setDenied(new NotDone('deleted'));
        return result;
      },
    }, data !== null);
    showPreviousTasks(client, key, data);
    setThere(true);
    return () => {
      active = false;
      close();
    };
  }, [key, source, client, data, denied]);
  if (denied) return <div role="alert" className="p-4">
    {reasonOf(denied, t)}
    <Button variant="outline" onClick={async () => {
      await source.tryAgain();
      retry();
    }}>{textFor(language).tryAgain}</Button>
  </div>;
  if (!isThere) return null;
  return <TasksView workspace={{ key, source }} />;
}

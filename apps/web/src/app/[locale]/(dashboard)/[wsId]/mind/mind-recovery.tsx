'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { createClient } from '@tuturuuu/supabase/next/client';
import { onSessionEnding } from '@tuturuuu/utils/session-events';
import type { MindBoardSnapshot } from '@tuturuuu/types/db';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { type MindRoute, readMind } from './recovery-data';

const MindCanvas = lazy(() => import('./mind-canvas'));

function downloadGraph(graph: MindBoardSnapshot) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(graph, null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `mind-${graph.board.id}.json`;
  link.click();
  setTimeout(URL.revokeObjectURL.bind(URL, url), 1000);
}

export function MindRecovery(route: MindRoute) {
  const actor = useWorkspaceActor();
  return <RecoverySession key={actor?.actorId} {...route} />;
}

function RecoverySession({ wsId, boardId }: MindRoute) {
  const t = useTranslations('mind');
  const actor = useWorkspaceActor();
  const client = useQueryClient();
  const actorId = actor?.actorId;
  const [revoked, setRevoked] = useState(false);
  const blocked = useRef(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    return () => {
      generation.current++;
    };
  }, [wsId, boardId]);
  useLayoutEffect(() => {
    if (!actorId) return;
    function revoke() {
      blocked.current = true;
      setRevoked(true);
      const filter = { queryKey: ['mind-recovery', actorId] };
      void client.cancelQueries(filter);
      client.removeQueries(filter);
    }
    const off = onSessionEnding(revoke);
    const {
      data: { subscription },
    } = createClient().auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || session?.user.id !== actorId) revoke();
    });
    return () => {
      subscription.unsubscribe();
      off();
    };
  }, [actorId, client]);
  const queryKey = [
    'mind-recovery',
    actor?.actorId,
    wsId,
    boardId ?? null,
  ] as const;
  const query = useQuery({
    queryKey,
    enabled: !!actor && !revoked,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
    placeholderData: undefined,
    queryFn: async ({ signal }) => {
      if (!actor || blocked.current)
        throw new InternalApiError('Missing actor', 403);
      actor.assertActive();
      const data = await readMind({ wsId, boardId }, actor.actorId, signal);
      if (blocked.current || signal.aborted)
        throw new InternalApiError('Session ended', 403);
      actor.assertActive();
      return data;
    },
  });
  if (revoked) return <Empty role="alert" title={t('recovery.unavailable')} />;
  const base = `/${encodeURIComponent(wsId)}/mind`;
  const loading = (
    <p role="status">{t(boardId ? 'loadingBoard' : 'loadingBoards')}</p>
  );
  const data =
    query.isSuccess && query.fetchStatus === 'idle' && actor
      ? query.data
      : undefined;
  const graph = data?.kind === 'graph' ? data.graph : undefined;
  const denied =
    !actor ||
    (query.error instanceof InternalApiError &&
      [400, 401, 403, 404, 422].includes(query.error.status));

  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-4 px-4 py-6 md:px-8">
      {boardId && (
        <Link className="text-sm underline underline-offset-4" href={base}>
          {t('boards.title')}
        </Link>
      )}
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 wrap-anywhere text-2xl font-semibold tracking-tight">
          {graph?.board.title || t('appName')}
        </h1>
        <Badge variant="secondary">{t('recovery.readOnly')}</Badge>
        {graph && (
          <Button
            variant="outline"
            onClick={async () => {
              // A refetch can start before React commits the loading state.
              const current = client.getQueryState(queryKey);
              if (
                blocked.current ||
                !actor ||
                current?.fetchStatus !== 'idle' ||
                current.status !== 'success' ||
                current.data !== data
              )
                return;
              actor.assertActive();
              const started = generation.current;
              const fresh = await query.refetch({ cancelRefetch: false });
              const latest = client.getQueryState(queryKey);
              if (
                blocked.current ||
                started !== generation.current ||
                !fresh.isSuccess ||
                fresh.data.kind !== 'graph' ||
                latest?.fetchStatus !== 'idle' ||
                latest.status !== 'success' ||
                latest.data !== fresh.data
              )
                return;
              actor.assertActive();
              downloadGraph(fresh.data.graph);
            }}
          >
            {t('recovery.download')}
          </Button>
        )}
      </header>
      {denied || query.isError ? (
        <Empty
          role="alert"
          title={
            denied
              ? t('recovery.unavailable')
              : t(boardId ? 'snapshotLoadErrorTitle' : 'boardLoadErrorTitle')
          }
          action={
            actor && (
              <Button variant="outline" onClick={() => void query.refetch()}>
                {t('actions.retry')}
              </Button>
            )
          }
        />
      ) : !data ? (
        loading
      ) : data.kind === 'list' ? (
        data.boards.length ? (
          <ul className="divide-y rounded-xl border bg-card">
            {data.boards.map((board) => (
              <li key={board.id}>
                <Link
                  href={`${base}/boards/${encodeURIComponent(board.id)}`}
                  className="block space-y-1 rounded-lg p-4 wrap-anywhere hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <h2 className="font-medium">{board.title}</h2>
                  {board.description && (
                    <p className="line-clamp-2 text-sm">{board.description}</p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {t('counts.nodes', { count: board.nodeCount })} ·{' '}
                    {t('counts.edges', { count: board.edgeCount })}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Empty announce title={t('emptyBoards')} />
        )
      ) : data.graph.nodes.length ? (
        <Suspense fallback={loading}>
          <MindCanvas
            key={JSON.stringify([actor?.actorId, wsId, boardId])}
            graph={data.graph}
          />
        </Suspense>
      ) : (
        <Empty announce title={t('recovery.empty')} />
      )}
    </div>
  );
}

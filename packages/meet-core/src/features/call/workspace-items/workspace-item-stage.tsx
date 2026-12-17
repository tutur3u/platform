'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import type { MeetEmbeddedWorkspaceItemContent } from '@tuturuuu/internal-api/meet-call';
import { RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { workspaceItemFailure } from './use-workspace-items';
import { WorkspaceItemAccessState } from './workspace-item-access-state';

type Content = MeetEmbeddedWorkspaceItemContent;

function StageSkeleton() {
  const t = useTranslations('meet.call.workspace_items.stage');
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t('loading')}
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      <Skeleton className="h-9 w-full" />
      <Skeleton className="min-h-40 w-full flex-1" />
    </div>
  );
}

const MeetDocStage = dynamic(
  () => import('./meet-doc-stage').then((m) => m.MeetDocStage),
  { ssr: false, loading: StageSkeleton }
);
const MeetSlidesStage = dynamic(
  () => import('./meet-slides-stage').then((m) => m.MeetSlidesStage),
  { ssr: false, loading: StageSkeleton }
);
const MeetSheetsStage = dynamic(
  () => import('./meet-sheets-stage').then((m) => m.MeetSheetsStage),
  { ssr: false, loading: StageSkeleton }
);

/** The body states of the stage; exactly one applies at a time. */
type StageView =
  | { kind: 'loading' }
  | { kind: 'forbidden' }
  | { kind: 'error'; title: string; canRetry: boolean }
  | { kind: 'ready'; mounted: Content; latest: Content };

/**
 * The shared Doc, Slide deck or Sheet, embedded in the stage. The editor is
 * mounted with one read of the content and keeps it; later background reads
 * only tell the editor a newer version exists. Reloading reads again and
 * remounts the editor with the result.
 */
export function WorkspaceItemStage({
  meetingId,
  query,
}: {
  meetingId: string;
  query: UseQueryResult<Content, unknown>;
}) {
  const t = useTranslations('meet.call.workspace_items');
  const [pinned, setPinned] = useState<{
    content: Content;
    key: number;
  } | null>(null);
  const [reloading, setReloading] = useState(false);
  const latest = query.data;
  // The first read mounts the editor; later reads never replace it.
  if (!pinned && latest) setPinned({ content: latest, key: 0 });

  async function reload() {
    setReloading(true);
    try {
      const result = await query.refetch();
      if (result.data)
        setPinned((current) => ({
          content: result.data,
          key: (current?.key ?? 0) + 1,
        }));
    } finally {
      setReloading(false);
    }
  }

  const failure = query.isError ? workspaceItemFailure(query.error) : null;
  // Lost access closes the editor until a read succeeds again, whatever else
  // fails in between; other failed background reads keep it.
  const [refused, setRefused] = useState(false);
  if (failure === 'forbidden' && !refused) setRefused(true);
  if (query.isSuccess && refused) setRefused(false);
  const view: StageView =
    failure === 'forbidden' || refused
      ? { kind: 'forbidden' }
      : pinned && latest && !reloading
        ? { kind: 'ready', mounted: pinned.content, latest }
        : failure
          ? {
              kind: 'error',
              title: t(`errors.${failure}`),
              canRetry: failure !== 'unavailable',
            }
          : { kind: 'loading' };

  switch (view.kind) {
    case 'loading':
      return <StageSkeleton />;
    case 'forbidden':
      return (
        <WorkspaceItemAccessState
          variant="restricted"
          checking={query.isFetching}
          onCheckAccess={() => void query.refetch()}
        />
      );
    case 'error':
      return (
        <div
          role="alert"
          className="flex flex-1 flex-col items-center justify-center gap-2 text-center"
        >
          <p className="font-semibold text-sm">{view.title}</p>
          {view.canRetry && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              <RefreshCw className="size-4" />
              {t('retry')}
            </Button>
          )}
        </div>
      );
    case 'ready':
      return (
        <StageEditor
          key={pinned?.key}
          meetingId={meetingId}
          mounted={view.mounted}
          latest={view.latest}
          onReload={() => void reload()}
        />
      );
  }
}

function StageEditor({
  meetingId,
  mounted,
  latest,
  onReload,
}: {
  meetingId: string;
  mounted: Content;
  latest: Content;
  onReload: () => void;
}) {
  switch (mounted.app) {
    case 'docs':
      return latest.app === 'docs' ? (
        <MeetDocStage
          meetingId={meetingId}
          content={mounted}
          latest={latest}
          onReload={onReload}
        />
      ) : null;
    case 'slides':
      return latest.app !== 'docs' ? (
        <MeetSlidesStage
          meetingId={meetingId}
          content={mounted}
          latest={latest}
          onReload={onReload}
        />
      ) : null;
    case 'sheets':
      return latest.app !== 'docs' ? (
        <MeetSheetsStage
          meetingId={meetingId}
          content={mounted}
          latest={latest}
          onReload={onReload}
        />
      ) : null;
  }
}

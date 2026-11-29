'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, RotateCcw } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, SkeletonText } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { WikiDiffView } from '@tuturuuu/ui/wiki/wiki-diff-view';
import { cn } from '@tuturuuu/utils/format';
import { useRouter } from '@/i18n/routing';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { wikiHref } from '../_lib/routes';
import { WikiRestoreDialog } from './wiki-restore-dialog';
import { wikiClient, wikiKeys } from './wiki-queries';

export interface WikiRevisionItem {
  revision: number;
  title: string;
  message: string | null;
  agent_label: string | null;
  created_at: string;
}

export function WikiHistory({
  wsId,
  ws,
  spaceSlug,
  path,
  currentRevision,
  currentBody,
  revisions,
  canEdit,
}: {
  wsId: string;
  ws: string;
  spaceSlug: string;
  path: string;
  currentRevision: number;
  currentBody: string;
  revisions: WikiRevisionItem[];
  canEdit: boolean;
}) {
  const t = useTranslations('wiki.history');
  const format = useFormatter();
  const router = useRouter();
  const client = wikiClient(wsId);
  const [selected, setSelected] = useState(
    revisions[0]?.revision ?? currentRevision
  );
  const [confirming, setConfirming] = useState(false);
  const bodyOf = (revision: number) => ({
    queryKey: wikiKeys.revision(wsId, spaceSlug, path, revision),
    queryFn: () =>
      revision === currentRevision
        ? Promise.resolve(currentBody)
        : client
            .getRevision(spaceSlug, path, revision)
            .then((data) => data.revision.body_md),
    enabled: revision > 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const after = useQuery(bodyOf(selected));
  const before = useQuery(bodyOf(selected - 1));

  const restore = useMutation({
    mutationFn: () =>
      client.restorePage(spaceSlug, path, {
        revision: selected,
        base_revision: currentRevision,
      }),
    onSuccess: (result) => {
      setConfirming(false);
      if (result.status === 'conflict') {
        toast.error(t('restore_conflict'));
        router.refresh();
        return;
      }
      toast.success(t('restored', { revision: selected }));
      router.push(wikiHref(ws).page(spaceSlug, path));
      router.refresh();
    },
    onError: () => toast.error(t('restore_failed')),
  });

  const loading = after.isPending || (selected > 1 && before.isPending);

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <ol aria-label={t('revisions')} className="space-y-1">
        {revisions.map((item) => (
          <li key={item.revision}>
            <button
              aria-current={item.revision === selected ? 'true' : undefined}
              className={cn(
                'w-full rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent',
                item.revision === selected && 'bg-accent'
              )}
              onClick={() => setSelected(item.revision)}
              type="button"
            >
              <span className="flex items-center gap-2 font-medium">
                {t('revision', { revision: item.revision })}
                {item.revision === currentRevision && (
                  <Badge variant="secondary">{t('current')}</Badge>
                )}
                {item.agent_label && (
                  <Bot
                    aria-label={item.agent_label}
                    className="size-3.5 text-muted-foreground"
                  />
                )}
              </span>
              <span className="block truncate text-muted-foreground">
                {item.message || t('no_message')}
              </span>
              <span className="block text-muted-foreground text-xs">
                {format.dateTime(new Date(item.created_at), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <section aria-live="polite" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-base tracking-tight">
            {t('changes_in', { revision: selected })}
          </h2>
          {canEdit && selected !== currentRevision && (
            <Button
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="gap-2"
              onClick={() => setConfirming(true)}
              size="sm"
              variant="outline"
            >
              <RotateCcw aria-hidden className="size-4" />
              {t('restore')}
            </Button>
          )}
        </div>
        {loading ? (
          <LoadingRegion srLabel={t('loading')}>
            <SkeletonText lines={6} />
          </LoadingRegion>
        ) : after.isError || before.isError ? (
          <p className="text-destructive text-sm" role="alert">
            {t('load_failed')}
          </p>
        ) : (
          <WikiDiffView
            after={after.data ?? ''}
            before={selected > 1 ? (before.data ?? '') : ''}
          />
        )}
      </section>
      <WikiRestoreDialog
        busy={restore.isPending}
        onConfirm={() => restore.mutate()}
        onOpenChange={setConfirming}
        open={confirming}
        revision={selected}
      />
    </div>
  );
}

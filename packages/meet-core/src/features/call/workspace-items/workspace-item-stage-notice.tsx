'use client';

import { CloudOff, Loader2, RefreshCw, TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';

/**
 * One notice above an embedded editor at a time:
 * - `conflict`: a save was refused because someone saved first; saving
 *   stops until the latest version is loaded.
 * - `newer`: a teammate saved a version this editor has not loaded. With
 *   unsaved edits, reloading says it discards them.
 * - `connecting`, `offline`, `unavailable`: the live Docs room's state.
 */
export type WorkspaceItemStageNoticeState =
  | { kind: 'none' }
  | { kind: 'conflict' }
  | { kind: 'newer'; dirty: boolean }
  | { kind: 'connecting' }
  | { kind: 'offline' }
  | { kind: 'unavailable' };

export function WorkspaceItemStageNotice({
  notice,
  onReload,
}: {
  notice: WorkspaceItemStageNoticeState;
  onReload: () => void;
}) {
  const t = useTranslations('meet.call.workspace_items.stage');
  switch (notice.kind) {
    case 'none':
      return null;
    case 'conflict':
      return (
        <Alert variant="warning" className="shrink-0">
          <TriangleAlert className="size-4" />
          <AlertTitle>{t('conflict_title')}</AlertTitle>
          <AlertDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{t('conflict_description')}</span>
              <ReloadButton label={t('reload_latest')} onReload={onReload} />
            </div>
          </AlertDescription>
        </Alert>
      );
    case 'newer':
      return (
        <Alert variant="info" className="shrink-0">
          <RefreshCw className="size-4" />
          <AlertDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {notice.dirty ? t('newer_with_edits') : t('newer_available')}
              </span>
              <ReloadButton
                label={notice.dirty ? t('discard_and_reload') : t('reload')}
                destructive={notice.dirty}
                onReload={onReload}
              />
            </div>
          </AlertDescription>
        </Alert>
      );
    case 'connecting':
      return (
        <p
          role="status"
          className="flex shrink-0 items-center gap-2 rounded-lg bg-muted px-3 py-2 text-muted-foreground text-sm"
        >
          <Loader2 className="size-4 animate-spin" />
          {t('realtime_connecting')}
        </p>
      );
    case 'offline':
    case 'unavailable':
      return (
        <Alert variant="warning" className="shrink-0">
          <CloudOff className="size-4" />
          <AlertDescription>
            {notice.kind === 'offline'
              ? t('realtime_offline')
              : t('realtime_unavailable')}
          </AlertDescription>
        </Alert>
      );
  }
}

function ReloadButton({
  label,
  destructive = false,
  onReload,
}: {
  label: string;
  destructive?: boolean;
  onReload: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={destructive ? 'destructive' : 'outline'}
      onClick={onReload}
    >
      <RefreshCw className="size-4" />
      {label}
    </Button>
  );
}

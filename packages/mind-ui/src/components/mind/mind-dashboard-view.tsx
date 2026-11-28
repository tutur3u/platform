'use client';

import { Bot, CircleAlert, RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { FloatingBar } from '@tuturuuu/ui/floating-bar';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { MindAiPanel } from './mind-ai-panel';
import { MindBoardSelectPrompt } from './mind-board-select-prompt';
import { MindCanvas } from './mind-canvas';
import { MindEmptyState } from './mind-empty-state';
import { MindHiveLauncher } from './mind-hive-launcher';
import { MindShell } from './mind-shell';
import type { MindDashboardModel } from './use-mind-dashboard-model';

export function MindDashboardView(model: MindDashboardModel) {
  const t = useTranslations('mind');

  if (
    !model.activeBoardId &&
    !model.boardsLoading &&
    !model.boardLoadFailed &&
    model.boardsCount > 0 &&
    model.workspaceSlug
  ) {
    return (
      <MindShell>
        <MindBoardSelectPrompt
          basePath={model.resolvedBasePath}
          mindPrefix={model.mindPrefix}
          workspaceSlug={model.workspaceSlug}
        />
      </MindShell>
    );
  }

  if (model.hasNoBoards) {
    return (
      <MindShell>
        <MindEmptyState />
      </MindShell>
    );
  }

  return (
    <MindShell>
      <div className="pointer-events-none absolute top-3 right-3 z-40 flex items-start gap-2">
        <FloatingBar
          aria-label={t('actions.canvasTools')}
          className="pointer-events-auto isolate bg-background/90"
        >
          {model.hiveHref ? (
            <MindHiveLauncher
              boardId={model.activeBoardId}
              disabled={!model.snapshot}
              hiveHref={model.hiveHref}
              workspaceId={model.wsId}
            />
          ) : null}
          <Button
            aria-label={t('actions.openAi')}
            className="touch-manipulation"
            onClick={model.onToggleAi}
            size="icon"
            type="button"
            variant={model.aiOpen ? 'secondary' : 'ghost'}
          >
            <Bot className="h-4 w-4" />
          </Button>
        </FloatingBar>
      </div>
      {model.boardLoadFailed ? (
        <CanvasErrorState
          description={t('boardLoadErrorDescription')}
          onRetry={model.onRetryBoards}
          retryLabel={t('actions.retry')}
          title={t('boardLoadErrorTitle')}
        />
      ) : model.hasNoBoards ? (
        <MindEmptyState />
      ) : model.snapshotLoadFailed ? (
        <CanvasErrorState
          description={t('snapshotLoadErrorDescription')}
          onRetry={model.onRetrySnapshot}
          retryLabel={t('actions.retry')}
          title={t('snapshotLoadErrorTitle')}
        />
      ) : model.snapshot ? (
        <MindCanvas
          key={model.snapshot.board.id}
          boardActionPending={model.boardActionPending}
          horizon={model.horizon}
          onDeleteBoard={model.onDeleteBoard}
          onHorizonChange={model.onHorizonChange}
          onRenameBoard={model.onRenameBoard}
          onSave={model.onSave}
          onSelectedTagsChange={model.onSelectedTagsChange}
          onSmartPrompt={model.onSmartPrompt}
          saving={model.saving}
          selectedTags={model.selectedTags}
          snapshot={model.snapshot}
          snapshotRefreshVersion={model.snapshotRefreshVersion}
        />
      ) : (
        <CanvasLoadingState />
      )}
      <MindAiPanel
        boardId={model.activeBoardId}
        collapsed={!model.aiOpen}
        nodes={model.snapshot?.nodes ?? []}
        onGraphSnapshotRefreshed={model.onRefreshSnapshot}
        onRetryPatches={model.onRetryPatches}
        onToggleCollapsed={model.onToggleAi}
        patches={model.patches}
        patchesError={model.patchesError ? t('ai.patchLoadError') : null}
        queuedPrompt={model.queuedAiPrompt}
        retryingPatches={model.retryingPatches}
        wsId={model.wsId}
      />
    </MindShell>
  );
}

function CanvasLoadingState() {
  return (
    <div className="min-h-0 flex-1 space-y-4 p-6">
      <Skeleton className="h-16 w-80 max-w-full" />
      <Skeleton className="h-[calc(100dvh-12rem)] w-full" />
    </div>
  );
}

function CanvasErrorState({
  description,
  onRetry,
  retryLabel,
  title,
}: {
  description: string;
  onRetry: () => void;
  retryLabel: string;
  title: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="max-w-md rounded-lg border border-dynamic-red/30 bg-dynamic-red/5 p-5 text-center">
        <CircleAlert className="mx-auto h-6 w-6 text-dynamic-red" />
        <h2 className="mt-3 font-semibold text-base">{title}</h2>
        <p className="mt-2 text-muted-foreground text-sm">{description}</p>
        <Button
          className="mt-4 gap-2"
          onClick={onRetry}
          size="sm"
          type="button"
          variant="outline"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{retryLabel}</span>
        </Button>
      </div>
    </div>
  );
}

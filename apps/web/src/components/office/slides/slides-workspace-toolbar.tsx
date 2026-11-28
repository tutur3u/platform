'use client';

import { CircleAlert, Loader2, Play, Printer, Save } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type {
  SlidesSaveStatusLabels,
  SlidesWorkspaceToolbarLabels,
} from './slides-workspace-types';
import type { SlidesSaveStatus } from './use-slides-save';

export interface SlidesWorkspaceToolbarProps {
  saveStatus: SlidesSaveStatus;
  onSave: () => void;
  onPresent: () => void;
  onPrint: () => void;
  /** Disables Present and Print when the deck has no slides. */
  hasSlides: boolean;
  labels: SlidesWorkspaceToolbarLabels;
  className?: string;
}

/** Save status and the deck-level actions shown above the editor. */
export function SlidesWorkspaceToolbar({
  saveStatus,
  onSave,
  onPresent,
  onPrint,
  hasSlides,
  labels,
  className,
}: SlidesWorkspaceToolbarProps) {
  const canSave = saveStatus.kind === 'dirty' || saveStatus.kind === 'error';

  return (
    <div
      role="toolbar"
      aria-label={labels.label}
      className={cn('flex flex-wrap items-center gap-2', className)}
    >
      <SlidesSaveStatusText status={saveStatus} labels={labels.status} />
      {saveStatus.kind === 'unavailable' ? null : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canSave}
          onClick={onSave}
        >
          {saveStatus.kind === 'saving' ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Save aria-hidden />
          )}
          {labels.save}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!hasSlides}
        onClick={onPrint}
      >
        <Printer aria-hidden />
        {labels.print}
      </Button>
      <Button type="button" size="sm" disabled={!hasSlides} onClick={onPresent}>
        <Play aria-hidden />
        {labels.present}
      </Button>
    </div>
  );
}

function SlidesSaveStatusText({
  status,
  labels,
}: {
  status: SlidesSaveStatus;
  labels: SlidesSaveStatusLabels;
}) {
  const text = statusText(status, labels);
  return (
    <p
      role="status"
      className={cn(
        'me-auto flex items-center gap-1.5 text-sm',
        status.kind === 'error' ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {status.kind === 'error' ? (
        <CircleAlert className="size-4" aria-hidden />
      ) : null}
      {text}
    </p>
  );
}

function statusText(
  status: SlidesSaveStatus,
  labels: SlidesSaveStatusLabels
): string | null {
  switch (status.kind) {
    case 'unavailable':
    case 'clean':
      return null;
    case 'dirty':
      return labels.dirty;
    case 'saving':
      return labels.saving;
    case 'saved':
      return labels.saved;
    case 'error':
      return labels.error;
  }
}

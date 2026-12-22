'use client';

import { CircleQuestionMark, Redo2, Save, Undo2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { HeatLegend } from './availability-legend';

/** Undo, redo and save for the viewer's own unsaved paint. */
export function PaintActions() {
  const t = useTranslations('meet-together-plan-details');
  const {
    isDirty,
    handleSave,
    isSaving,
    saveFailed,
    canUndo,
    canRedo,
    undo,
    redo,
  } = useTimeBlocking();

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 sm:justify-end">
        <Button
          variant="outline"
          size="icon"
          onClick={undo}
          disabled={!canUndo}
          aria-label={t('undo')}
        >
          <Undo2 />
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={redo}
          disabled={!canRedo}
          aria-label={t('redo')}
        >
          <Redo2 />
        </Button>
        <Button
          className="flex-1 sm:flex-none"
          onClick={handleSave}
          disabled={!isDirty || isSaving}
        >
          <Save />
          {isSaving ? t('saving') : t('save_changes')}
        </Button>
      </div>
      {saveFailed && (
        <p className="text-destructive text-sm sm:text-right">
          {t('cant_update_plan_right_now')}
        </p>
      )}
    </div>
  );
}

/** The heat legend and the peak-only switch for the group view. */
export function GroupControls({
  peakOnly,
  onPeakOnlyChange,
}: {
  peakOnly: boolean;
  onPeakOnlyChange: (peakOnly: boolean) => void;
}) {
  const t = useTranslations('meet-together-plan-details');
  const peakId = useId();
  const { filteredUserIds } = useTimeBlocking();

  return (
    <div className="flex items-center justify-between gap-4 sm:justify-end">
      {!peakOnly && <HeatLegend />}
      <div className="ml-auto flex items-center gap-2">
        <Label htmlFor={peakId}>{t('peak_only')}</Label>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('peak_only_description')}
              className="rounded-sm text-muted-foreground"
            >
              <CircleQuestionMark className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('peak_only_description')}</TooltipContent>
        </Tooltip>
        <Switch
          id={peakId}
          checked={peakOnly}
          onCheckedChange={onPeakOnlyChange}
          disabled={filteredUserIds.length > 0}
        />
      </div>
    </div>
  );
}

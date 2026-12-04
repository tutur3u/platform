'use client';

import { Columns2, Square } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { ActivityOpenPlacement } from './activity-open';
import type { PendingActivityOpen } from './use-activity-open-prompt';

/**
 * DS dialog asking whether a newly opened activity should replace currently
 * open activities ("only this") or appear alongside them, with session memory
 * and optional room-wide broadcast for hosts.
 */
export function ActivityOpenPlacementDialog({
  pending,
  canBroadcast,
  onConfirm,
  onCancel,
}: {
  pending: PendingActivityOpen | null;
  canBroadcast: boolean;
  onConfirm: (
    placement: ActivityOpenPlacement,
    options: { remember: boolean; broadcast: boolean }
  ) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('meet.call.activity_placement');
  const rememberId = useId();
  const broadcastId = useId();
  const [remember, setRemember] = useState(false);
  const [broadcastOverride, setBroadcastOverride] = useState<boolean | null>(
    null
  );

  const open = pending !== null;
  const broadcast = broadcastOverride ?? pending?.broadcast ?? canBroadcast;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setRemember(false);
      setBroadcastOverride(null);
      onCancel();
    }
  };

  const choose = (placement: ActivityOpenPlacement) => {
    const chosenRemember = remember;
    const chosenBroadcast = canBroadcast && broadcast;
    setRemember(false);
    setBroadcastOverride(null);
    onConfirm(placement, {
      remember: chosenRemember,
      broadcast: chosenBroadcast,
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <LocalizedDialogContent className="gap-4 rounded-2xl sm:max-w-md">
        {/* Phones center the title; the inset keeps it clear of the close button. */}
        <DialogHeader className="max-sm:px-6">
          <DialogTitle>
            {pending?.label
              ? t('title_named', { name: pending.label })
              : t('title')}
          </DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Button
            type="button"
            variant="outline"
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="h-auto flex-col items-start gap-1.5 rounded-xl p-3.5 text-left whitespace-normal"
            onClick={() => choose('only')}
          >
            <span className="inline-flex items-center gap-2 font-semibold text-sm">
              <Square aria-hidden="true" className="size-4 shrink-0" />
              {t('only_label')}
            </span>
            <span className="font-normal text-muted-foreground text-xs">
              {t('only_description')}
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="h-auto flex-col items-start gap-1.5 rounded-xl p-3.5 text-left whitespace-normal"
            onClick={() => choose('alongside')}
          >
            <span className="inline-flex items-center gap-2 font-semibold text-sm">
              <Columns2 aria-hidden="true" className="size-4 shrink-0" />
              {t('alongside_label')}
            </span>
            <span className="font-normal text-muted-foreground text-xs">
              {t('alongside_description')}
            </span>
          </Button>
        </div>
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id={rememberId}
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
            <Label htmlFor={rememberId} className="cursor-pointer text-sm">
              {t('remember_session')}
            </Label>
          </div>
          {canBroadcast && (
            <div className="flex items-center gap-2">
              <Checkbox
                id={broadcastId}
                checked={broadcast}
                onCheckedChange={(checked) =>
                  setBroadcastOverride(checked === true)
                }
              />
              {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
              <Label htmlFor={broadcastId} className="cursor-pointer text-sm">
                {t('broadcast_room')}
              </Label>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="rounded-full"
            onClick={() => handleOpenChange(false)}
          >
            {t('cancel')}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    </Dialog>
  );
}

'use client';

import { ArrowLeft, Ellipsis, Send, Square, Users } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LiveBadge } from '../components/live-activities-section';
import { useLiveActivities } from '../hooks/use-live-activities';
import { useActivityStopControl } from './activity-stop';

const iconButton = 'size-8 shrink-0 rounded-full pointer-coarse:size-11';

/**
 * A live activity's header: Live, how many people are in it, and for whoever
 * runs it, Send invite again and Close for everyone behind a confirmation. A
 * host or co-host also gets Stop and close for everyone while a poll or
 * attempt runs, which ends it first. Back to call closes it for this person
 * only; it stays live. Renders nothing for an activity that is not live.
 */
export function LiveActivityHeader({
  activityId,
  title,
  onBack,
  onCloseForEveryone,
}: {
  activityId: string;
  title: string;
  onBack: () => void;
  /** The stage's close for everyone; settles false when the room declines. */
  onCloseForEveryone?: (activityId: string) => void | Promise<boolean>;
}) {
  const t = useTranslations('meet.call.activities');
  const stageT = useTranslations('meet.call.stage_layout');
  const live = useLiveActivities();
  const stop = useActivityStopControl(activityId, title);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const entry = live?.entryOf(activityId);
  if (!live || !entry) return null;
  const runs = live.canRun(entry);
  const invite = () => {
    setBusy(true);
    live
      .inviteLiveActivity(activityId)
      .then(() => toast(t('invite_sent', { name: title })))
      .catch(() => toast.error(t('invite_failed', { name: title })))
      .finally(() => setBusy(false));
  };
  const close = async () => {
    setBusy(true);
    const accepted = onCloseForEveryone
      ? await onCloseForEveryone(activityId)
      : await live.closeLiveActivity(activityId).then(
          () => true,
          () => false
        );
    setBusy(false);
    setConfirming(false);
    if (accepted === false) toast.error(t('close_failed', { name: title }));
    // The stage's own close leaves the pane; the starter's close does not.
    else if (!onCloseForEveryone) onBack();
  };
  return (
    <div className="flex shrink-0 items-center gap-1">
      <LiveBadge />
      <span className="hidden whitespace-nowrap text-muted-foreground text-xs sm:inline">
        {t('here_count', live.hereCount(activityId))}
      </span>
      {runs && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={iconButton}
          aria-label={t('invite_again')}
          title={t('invite_again')}
          disabled={busy}
          onClick={invite}
        >
          <Send aria-hidden="true" className="size-4" />
        </Button>
      )}
      {runs && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className={iconButton}
              aria-label={t('more_named', { name: title })}
            >
              <Ellipsis aria-hidden="true" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setConfirming(true)}
            >
              <Users aria-hidden="true" />
              {t('close_for_everyone')}
            </DropdownMenuItem>
            {onCloseForEveryone && stop.stopAndClose && (
              <DropdownMenuItem
                variant="destructive"
                disabled={stop.stopping}
                onSelect={stop.stopAndClose}
              >
                <Square aria-hidden="true" />
                {stageT('stop_and_close_for_everyone')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className={iconButton}
        aria-label={t('back')}
        title={t('back')}
        onClick={onBack}
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
      </Button>
      <Dialog
        open={confirming}
        onOpenChange={(open) => !busy && setConfirming(open)}
      >
        <LocalizedDialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('close_confirm_title', { name: title })}
            </DialogTitle>
            <DialogDescription>{t('close_confirm_body')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void close()}
            >
              {t('close_for_everyone')}
            </Button>
          </DialogFooter>
        </LocalizedDialogContent>
      </Dialog>
    </div>
  );
}

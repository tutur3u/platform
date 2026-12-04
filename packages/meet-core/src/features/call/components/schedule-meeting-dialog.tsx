'use client';

import { Loader2 } from '@tuturuuu/icons';
import { createWorkspaceMeeting } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { normalizeMeetingTime } from '../lib/meeting-time';

type ScheduledMeeting = {
  meeting: { id: string };
  calendarEvent?: { id: string; start_at: string; end_at: string; url: string };
};

function defaultScheduledTime() {
  const value = new Date(Date.now() + 60 * 60 * 1000);
  value.setMinutes(Math.ceil(value.getMinutes() / 15) * 15, 0, 0);
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

/** Creates a meeting at a chosen time and adds it to Tuturuuu Calendar. */
export function ScheduleMeetingDialog({
  onCreated,
  onOpenChange,
  open,
  returnFocusTo,
  wsId,
}: {
  onCreated: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /**
   * Where focus goes when the dialog closes, for openers that are gone by
   * then (a menu item). Without it, focus returns to the opening control.
   */
  returnFocusTo?: () => HTMLElement | null;
  wsId: string;
}) {
  const t = useTranslations('meet.meetings');
  const nameRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const durationRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scheduleMeeting = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const name = nameRef.current?.value.trim();
    const localTime = timeRef.current?.value;
    const duration = Number(durationRef.current?.value || 60);
    if (!name) {
      setError(t('name_required'));
      return;
    }
    if (!localTime || !Number.isFinite(duration) || duration < 15) {
      setError(t('schedule_invalid'));
      return;
    }

    const startAt = normalizeMeetingTime(localTime);
    const endDate = new Date(new Date(startAt).getTime() + duration * 60_000);
    if (Number.isNaN(endDate.getTime())) {
      setError(t('schedule_invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await createWorkspaceMeeting<ScheduledMeeting>(wsId, {
        name,
        time: startAt,
        schedule: { endTime: endDate.toISOString() },
      });
      onOpenChange(false);
      onCreated();
      toast.success(t('scheduled'), {
        action: response.calendarEvent
          ? {
              label: t('open_calendar'),
              onClick: () =>
                window.open(
                  response.calendarEvent?.url,
                  '_blank',
                  'noopener,noreferrer'
                ),
            }
          : undefined,
      });
    } catch {
      setError(t('schedule_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        setError(null);
      }}
    >
      <LocalizedDialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          const target = returnFocusTo?.();
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('schedule_title')}</DialogTitle>
          <DialogDescription>{t('schedule_later_hint')}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={scheduleMeeting}>
          <div className="space-y-2">
            <Label htmlFor="meeting-name">{t('name')}</Label>
            <Input
              autoFocus
              id="meeting-name"
              placeholder={t('name_placeholder')}
              ref={nameRef}
              required
            />
          </div>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div className="space-y-2">
              <Label htmlFor="meeting-time">{t('time')}</Label>
              <Input
                defaultValue={defaultScheduledTime()}
                id="meeting-time"
                placeholder={t('time')}
                ref={timeRef}
                required
                type="datetime-local"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="meeting-duration">{t('duration')}</Label>
              <Input
                defaultValue="60"
                id="meeting-duration"
                min="15"
                placeholder={t('duration_placeholder')}
                ref={durationRef}
                required
                step="15"
                type="number"
              />
            </div>
          </div>
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t('cancel')}
              </Button>
            </DialogClose>
            <Button disabled={busy} type="submit">
              {busy && (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
              )}
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </LocalizedDialogContent>
    </Dialog>
  );
}

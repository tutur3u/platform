'use client';

import { Loader2 } from '@tuturuuu/icons';
import {
  createWorkspaceMeeting,
  InternalApiError,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { DateTimeField } from '@tuturuuu/ui/custom/date-time-field';
import { DurationSelect } from '@tuturuuu/ui/custom/duration-select';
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
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useMemo, useState } from 'react';
import { MEETING_NAME_MAX_LENGTH } from '../lib/meeting-display-name';
import {
  defaultScheduledStart,
  scheduleErrorKey,
  scheduleWindow,
} from './schedule-meeting-values';

type ScheduledMeeting = {
  meeting: { id: string };
  calendarEvent?: { id: string; start_at: string; end_at: string; url: string };
};

type Submission =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'error'; message: string };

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
        {/* Mounted per open, so each open starts from fresh defaults. */}
        {open && (
          <ScheduleMeetingForm
            onScheduled={() => {
              onOpenChange(false);
              onCreated();
            }}
            wsId={wsId}
          />
        )}
      </LocalizedDialogContent>
    </Dialog>
  );
}

function ScheduleMeetingForm({
  onScheduled,
  wsId,
}: {
  onScheduled: () => void;
  wsId: string;
}) {
  const t = useTranslations('meet.meetings');
  const locale = useLocale();
  const [name, setName] = useState('');
  const [start, setStart] = useState<Date>(() => defaultScheduledStart());
  const [duration, setDuration] = useState(60);
  const [submission, setSubmission] = useState<Submission>({ kind: 'idle' });
  const pending = submission.kind === 'pending';
  // Fixed per open: the earliest pickable moment is when the dialog opened.
  const [openedAt] = useState(() => new Date());
  const minutes = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: 'unit',
        unit: 'minute',
        unitDisplay: 'short',
      }),
    [locale]
  );

  const scheduleMeeting = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setSubmission({ kind: 'error', message: t('name_required') });
      return;
    }
    const slot = scheduleWindow(start, duration);
    if (!slot) {
      setSubmission({ kind: 'error', message: t('schedule_invalid') });
      return;
    }
    setSubmission({ kind: 'pending' });
    try {
      const response = await createWorkspaceMeeting<ScheduledMeeting>(wsId, {
        name: trimmed,
        time: slot.startAt,
        schedule: { endTime: slot.endAt },
      });
      setSubmission({ kind: 'idle' });
      onScheduled();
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
    } catch (error) {
      setSubmission({
        kind: 'error',
        message: t(
          scheduleErrorKey(
            error instanceof InternalApiError
              ? { code: error.code, status: error.status }
              : null
          )
        ),
      });
    }
  };

  return (
    <form className="space-y-4" onSubmit={scheduleMeeting}>
      <div className="space-y-2">
        <Label htmlFor="meeting-name">{t('name')}</Label>
        <Input
          autoFocus
          id="meeting-name"
          maxLength={MEETING_NAME_MAX_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('name_placeholder')}
          required
          value={name}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="meeting-date">{t('time')}</Label>
        <DateTimeField
          disabled={pending}
          id="meeting-date"
          labels={{
            datePlaceholder: t('date_placeholder'),
            timeLabel: t('start_time'),
            timePlaceholder: t('time_placeholder'),
          }}
          locale={locale}
          minDate={openedAt}
          onChange={setStart}
          value={start}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="meeting-duration">{t('duration')}</Label>
        <DurationSelect
          disabled={pending}
          formatMinutes={(value) => minutes.format(value)}
          id="meeting-duration"
          onChange={setDuration}
          placeholder={t('duration_placeholder')}
          value={duration}
        />
      </div>
      {submission.kind === 'error' && (
        <p className="text-destructive text-sm" role="alert">
          {submission.message}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button disabled={pending} type="button" variant="outline">
            {t('cancel')}
          </Button>
        </DialogClose>
        <Button disabled={pending} type="submit">
          {pending && (
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          )}
          {t('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

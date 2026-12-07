'use client';

import {
  deleteWorkspaceMeeting,
  InternalApiError,
  saveWorkspaceMeetingName,
  updateMeetCallTitle,
} from '@tuturuuu/internal-api';
import {
  isStoredDefaultMeetingName,
  MEETING_NAME_MAX_LENGTH,
} from '@tuturuuu/meet-core/features/call/lib/meeting-display-name';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { DateTimeField } from '@tuturuuu/ui/custom/date-time-field';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import type { ScheduledMeeting } from './types';

/** The open management dialog; the server enforces creator or admin rights. */
export type ManageTarget =
  | { kind: 'none' }
  | { kind: 'edit'; meeting: ScheduledMeeting }
  | { kind: 'delete'; meeting: ScheduledMeeting };

type Submission =
  | { kind: 'idle' }
  | { kind: 'pending' }
  | { kind: 'error'; message: string };

/** A stored default name is shown as an empty field, not as a title. */
function editableName(name: string) {
  return isStoredDefaultMeetingName(name) ? '' : name;
}

function storedTime(value: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

type EditValues = { name: string; time: Date | undefined };

export function MeetingManageDialogs({
  wsId,
  target,
  onClose,
  onChanged,
}: {
  wsId: string;
  target: ManageTarget;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations('meet.meetings');
  const [submission, setSubmission] = useState<Submission>({ kind: 'idle' });
  const pending = submission.kind === 'pending';
  const close = () => {
    if (pending) return;
    setSubmission({ kind: 'idle' });
    onClose();
  };

  const submitEdit = async (values: EditValues) => {
    if (target.kind !== 'edit' || pending) return;
    const { meeting } = target;
    const ownerWsId = meeting.wsId ?? wsId;
    // An untitled meeting may stay untitled while its time changes.
    const name =
      values.name.trim() ||
      (isStoredDefaultMeetingName(meeting.name) ? meeting.name : '');
    const time = values.time;
    if (!name) {
      setSubmission({ kind: 'error', message: t('name_required') });
      return;
    }
    setSubmission({ kind: 'pending' });
    try {
      // A rename goes through the Meet title route, which announces it to the
      // live room; the workspace meeting route then retitles the meeting's
      // Calendar event (best effort, the rename is already saved). An unset
      // time keeps the stored time.
      const renamed =
        name !== meeting.name
          ? (await updateMeetCallTitle(meeting.id, name)).name
          : null;
      const previousName = meeting.name;
      if (time && time.getTime() !== storedTime(meeting.time)?.getTime())
        await saveWorkspaceMeetingName(ownerWsId, meeting.id, renamed ?? name, {
          previousName,
          time: time.toISOString(),
        });
      else if (renamed !== null)
        await saveWorkspaceMeetingName(ownerWsId, meeting.id, renamed, {
          previousName,
        }).catch(() => undefined);
      setSubmission({ kind: 'idle' });
      onClose();
      onChanged();
    } catch (error) {
      setSubmission({
        kind: 'error',
        message: t(
          error instanceof InternalApiError && error.status === 403
            ? 'update_forbidden'
            : 'update_failed'
        ),
      });
    }
  };

  const confirmDelete = async () => {
    if (target.kind !== 'delete' || pending) return;
    setSubmission({ kind: 'pending' });
    try {
      await deleteWorkspaceMeeting(
        target.meeting.wsId ?? wsId,
        target.meeting.id
      );
      setSubmission({ kind: 'idle' });
      onClose();
      onChanged();
    } catch (error) {
      setSubmission({ kind: 'idle' });
      toast.error(
        error instanceof InternalApiError &&
          error.code === 'MEETING_DELETE_BLOCKED'
          ? t('delete_blocked')
          : t('delete_failed')
      );
    }
  };

  return (
    <>
      <Dialog
        onOpenChange={(open) => !open && close()}
        open={target.kind === 'edit'}
      >
        <LocalizedDialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('edit_title')}</DialogTitle>
          </DialogHeader>
          {target.kind === 'edit' && (
            <EditMeetingForm
              key={target.meeting.id}
              meeting={target.meeting}
              onSubmit={(values) => void submitEdit(values)}
              submission={submission}
            />
          )}
        </LocalizedDialogContent>
      </Dialog>

      <AlertDialog
        onOpenChange={(open) => !open && close()}
        open={target.kind === 'delete'}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('delete_description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>
              {t('cancel')}
            </AlertDialogCancel>
            <Button
              disabled={pending}
              onClick={() => void confirmDelete()}
              type="button"
              variant="destructive"
            >
              {pending ? t('deleting') : t('delete')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function EditMeetingForm({
  meeting,
  onSubmit,
  submission,
}: {
  meeting: ScheduledMeeting;
  onSubmit: (values: EditValues) => void;
  submission: Submission;
}) {
  const t = useTranslations('meet.meetings');
  const locale = useLocale();
  const [name, setName] = useState(() => editableName(meeting.name));
  const [time, setTime] = useState(() => storedTime(meeting.time));
  const pending = submission.kind === 'pending';

  return (
    <form
      className="space-y-4"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit({ name, time });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="edit-meeting-name">{t('name')}</Label>
        <Input
          id="edit-meeting-name"
          maxLength={MEETING_NAME_MAX_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('name_placeholder')}
          value={name}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="edit-meeting-date">{t('time')}</Label>
        <DateTimeField
          disabled={pending}
          id="edit-meeting-date"
          labels={{
            datePlaceholder: t('date_placeholder'),
            timeLabel: t('start_time'),
            timePlaceholder: t('time_placeholder'),
          }}
          locale={locale}
          onChange={setTime}
          value={time}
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
          {pending ? t('saving') : t('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

'use client';
import { useMutation } from '@tanstack/react-query';
import { Check, Circle, Leaf, Loader2, Pencil, X } from '@tuturuuu/icons';
import { renameMeetCall } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type ReactElement, useId, useState } from 'react';
import {
  isStoredDefaultMeetingName,
  MEETING_NAME_MAX_LENGTH,
} from '../lib/meeting-display-name';
import { MeetingActionHint } from './meeting-action-hint';
import { topBarIconClass, topBarIndicatorClass } from './top-bar-button';

export function MeetingTitle({
  meetingId,
  title,
  canManage,
  renameRestricted,
  onSaved,
  trigger,
}: {
  meetingId: string;
  title: string;
  canManage: boolean;
  renameRestricted?: boolean;
  onSaved: (title: string) => void;
  trigger?: ReactElement;
}) {
  const t = useTranslations('meet.call');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(title);
  const [saved, setSaved] = useState<{ previous: string; name: string }>();
  const displayed = saved?.previous === title ? saved.name : title;
  const { isPending: busy, mutate: rename } = useMutation({
    mutationKey: ['meet-call-title', meetingId],
    mutationFn: ({ name }: { name: string; previousTitle: string }) =>
      renameMeetCall(meetingId, name),
    onError: () => toast.error(t('title_save_failed')),
    onSuccess: ({ name }, { previousTitle }) => {
      setSaved({ previous: previousTitle, name });
      onSaved(name);
      setOpen(false);
    },
  });
  return (
    <div className="min-w-0 shrink">
      {renameRestricted ? (
        <MeetingActionHint label={t('room_admin_workspace_required')}>
          <h1 className="truncate font-medium text-sm" tabIndex={0}>
            {title}
          </h1>
        </MeetingActionHint>
      ) : canManage ? (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!busy) {
              setOpen(next);
              if (next)
                setDraft(
                  isStoredDefaultMeetingName(displayed) ? '' : displayed
                );
            }
          }}
        >
          {trigger ? (
            <DialogTrigger asChild>{trigger}</DialogTrigger>
          ) : (
            <MeetingActionHint label={t('edit_title')}>
              <DialogTrigger asChild>
                <button
                  type="button"
                  className="group flex max-w-full items-center gap-2 rounded-xl px-2 py-1 text-left pointer-coarse:min-h-11 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t('edit_title_of', { title: displayed })}
                >
                  <h1 className="truncate font-medium text-sm">{displayed}</h1>
                  <Pencil className="size-4 shrink-0 text-muted-foreground opacity-50 group-hover:opacity-100" />
                </button>
              </DialogTrigger>
            </MeetingActionHint>
          )}
          <LocalizedDialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{t('edit_title')}</DialogTitle>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                const name = draft.trim();
                if (!busy && name) rename({ name, previousTitle: title });
              }}
            >
              <div className="grid gap-2">
                <Label htmlFor={id}>{t('meeting_title')}</Label>
                <Input
                  id={id}
                  autoFocus
                  maxLength={MEETING_NAME_MAX_LENGTH}
                  placeholder={t('meeting_title_placeholder')}
                  value={draft}
                  disabled={busy}
                  onChange={(event) => setDraft(event.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="rounded-full"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  <X className="size-4" />
                  {t('cancel')}
                </Button>
                <Button
                  type="submit"
                  className="rounded-full"
                  disabled={busy || !draft.trim()}
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  {t(busy ? 'saving_title' : 'save_title')}
                </Button>
              </div>
            </form>
          </LocalizedDialogContent>
        </Dialog>
      ) : (
        <h1 className="truncate font-medium text-sm">{title}</h1>
      )}
    </div>
  );
}

/** Quiet status chips beside the info button: solo mode and live recording. */
export function MeetingStatus({
  solo,
  recording,
}: {
  solo: boolean;
  recording: boolean;
}) {
  const t = useTranslations('meet.call');
  return (
    <>
      {solo && (
        <MeetingActionHint label={t('solo_mode')}>
          <output
            aria-label={t('solo_mode')}
            className={`${topBarIndicatorClass} max-[379px]:hidden`}
            data-slot="solo-status-indicator"
            tabIndex={0}
          >
            <Leaf aria-hidden="true" className={topBarIconClass} />
          </output>
        </MeetingActionHint>
      )}
      {recording && (
        <output
          aria-live="polite"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-3 text-destructive text-xs shadow-elevation-1"
        >
          <Circle className="size-2 fill-current motion-safe:animate-pulse" />
          <span className="max-[379px]:sr-only">{t('recording')}</span>
        </output>
      )}
    </>
  );
}

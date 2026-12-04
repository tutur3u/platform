'use client';

import { LogIn } from '@tuturuuu/icons';
import { createWorkspaceMeeting } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { parseMeetingCode } from '../lib/meeting-code-input';
import { encodeRoomCode } from '../lib/room-code';
import { OptimisticMeetingLobby } from '../prejoin/optimistic-meeting-lobby';
import { NewMeetingSplitButton } from './new-meeting-split-button';
import { ScheduleMeetingDialog } from './schedule-meeting-dialog';
import { useInstantMeeting } from './use-instant-meeting';

type CreatedMeeting = { meeting: { id: string } };

/**
 * The Meetings page actions: a New meeting split button (with Schedule in its
 * menu) for viewers who may create meetings, and Join meeting for everyone.
 */
export function MeetingEntry({
  canCreate,
  hostName,
  instantLobby,
  onCreated,
  onScheduleOpenChange,
  scheduleOpen: controlledScheduleOpen,
  wsId,
}: {
  canCreate: boolean;
  /** The host's display name, for the default title of an instant meeting. */
  hostName?: string;
  /**
   * Who joins an instant meeting. When set, New meeting shows the pre-join
   * stage at once and creates the meeting behind it.
   */
  instantLobby?: { displayName: string; avatarUrl?: string };
  onCreated: () => void;
  /** Lets the page open the schedule dialog from elsewhere (an empty state). */
  onScheduleOpenChange?: (open: boolean) => void;
  scheduleOpen?: boolean;
  wsId: string;
}) {
  const t = useTranslations('meet.meetings');
  const router = useRouter();
  const [localScheduleOpen, setLocalScheduleOpen] = useState(false);
  const scheduleOpen = controlledScheduleOpen ?? localScheduleOpen;
  const setScheduleOpen = onScheduleOpenChange ?? setLocalScheduleOpen;
  // The Schedule menu item is gone when its dialog closes, so focus returns
  // to the chevron that opened the menu.
  const optionsRef = useRef<HTMLButtonElement>(null);
  const scheduleFromMenu = useRef(false);
  const startRef = useRef<HTMLButtonElement>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = hostName?.trim()
    ? t('default_title', { name: hostName.trim() })
    : t('untitled');
  const instant = useInstantMeeting({
    identity: instantLobby,
    onCreated,
    title,
    wsId,
  });

  const startMeeting = async () => {
    if (busy || !canCreate) return;
    if (instant.enabled) {
      instant.start();
      return;
    }
    setBusy(true);
    try {
      const response = await createWorkspaceMeeting<CreatedMeeting>(wsId, {
        name: title,
        time: new Date().toISOString(),
      });
      router.push(`/r/${encodeRoomCode(response.meeting.id)}`);
    } catch {
      toast.error(t('create_failed'));
    } finally {
      setBusy(false);
    }
  };

  const joinMeeting = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const meetingId = parseMeetingCode(code, window.location.origin);
    if (!meetingId) {
      setError(t('invalid_code'));
      return;
    }
    router.push(`/r/${encodeRoomCode(meetingId)}`);
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {canCreate && (
        <>
          <NewMeetingSplitButton
            busy={busy}
            onIntent={instant.enabled ? instant.preload : undefined}
            onSchedule={() => {
              scheduleFromMenu.current = true;
              setScheduleOpen(true);
            }}
            onStart={() => void startMeeting()}
            optionsRef={optionsRef}
            startRef={startRef}
          />
          <ScheduleMeetingDialog
            onCreated={onCreated}
            onOpenChange={setScheduleOpen}
            open={scheduleOpen}
            returnFocusTo={() => {
              const fromMenu = scheduleFromMenu.current;
              scheduleFromMenu.current = false;
              return fromMenu ? optionsRef.current : null;
            }}
            wsId={wsId}
          />
          {instant.entry && (
            <OptimisticMeetingLobby
              entry={instant.entry}
              onBack={instant.back}
              onRetry={instant.retry}
              overlay
              returnFocusTo={() => startRef.current}
            />
          )}
        </>
      )}

      <Dialog
        open={joinOpen}
        onOpenChange={(open) => {
          setJoinOpen(open);
          setError(null);
        }}
      >
        <DialogTrigger asChild>
          <Button className="max-sm:h-11" size="sm" variant="outline">
            <LogIn aria-hidden className="size-4" />
            {t('join')}
          </Button>
        </DialogTrigger>
        <LocalizedDialogContent
          aria-describedby={undefined}
          className="sm:max-w-md"
        >
          <DialogHeader>
            <DialogTitle>{t('join_title')}</DialogTitle>
          </DialogHeader>
          <form className="space-y-4" onSubmit={joinMeeting}>
            <div className="space-y-2">
              <Label htmlFor="join-code">{t('meeting_code')}</Label>
              <Input
                autoFocus
                id="join-code"
                onChange={(event) => setCode(event.target.value)}
                placeholder={t('code_placeholder')}
                value={code}
              />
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
              <Button disabled={!code.trim()} type="submit">
                {t('join_submit')}
              </Button>
            </DialogFooter>
          </form>
        </LocalizedDialogContent>
      </Dialog>
    </div>
  );
}

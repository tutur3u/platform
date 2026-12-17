'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AudioLines } from '@tuturuuu/icons';
import { confirmMeetMiraAccount } from '@tuturuuu/internal-api';
import { Switch } from '@tuturuuu/ui/switch';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { useLiveSession } from '../../live-assistant/live-session-store';
import { miraAccountConfirmationKey } from '../../live-assistant/use-mira-account-confirmation';
import { useMiraRoomVoiceContext } from '../hooks/use-mira-room-voice';
import { MIRA_SETTINGS_TAB } from '../../live-assistant/use-mira-audience';
import { RoomMiraFooter } from './room-mira-footer';
import { MiraConfirmDialog } from './mira-confirm-dialog';
import { useMiraControlHost } from './mira-control-request';
import { MiraPrivateEntry } from './mira-private-entry';
import { MiraRoomVoiceSection } from './mira-voice-bar';
import { ReportMinor } from './mira-report-minor';
import { useOpenMeetSettings } from '../../meet-settings/open-settings';
import { RoomMiraChip } from './room-mira-chip';
import { RoomMiraStatusRow } from './room-mira-status-row';
import {
  RoomMiraRoomNotice,
  useRoomMiraFirstJoinNotice,
} from './room-mira-room-notice';
import { useMiraChoicePrompt } from './use-mira-choice-prompt';
import { roomMiraConsentKey, useRoomMira } from './use-room-mira';

export function RoomMiraPopover({
  meetingId,
  accountId,
  acceptanceEventId,
}: {
  meetingId: string;
  accountId?: string;
  acceptanceEventId?: string;
}) {
  const t = useTranslations('meet.mira_consent');
  const live = useTranslations('meet.live');
  const locale = useLocale();
  const queryClient = useQueryClient();
  const mira = useRoomMira(meetingId, accountId);
  const roomVoice = useMiraRoomVoiceContext();
  const data = mira.data;
  const status = data?.accountConfirmation;
  const active = data?.acceptance;
  const session = useLiveSession(meetingId, accountId);
  const openSettings = useOpenMeetSettings();
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<'host' | 'personal' | null>(null);
  const choiceId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const focusElsewhere = useRef(false);
  const [dismissed, setDismissed] = useState(false);
  const prompted =
    !!accountId &&
    status === 'required' &&
    !!active &&
    data?.lastChoice !== 'off' &&
    !dismissed;
  const on = data?.choice === 'on' && !data.pausing;
  const busy = mira.choosing || mira.turningOn || !!data?.pausing;
  const canEnable =
    !!accountId && (status === 'required' || status === 'confirmed');

  // The room broadcasts its acceptance changes through the existing chat
  // notice stream. Polling still covers reconnects and missing notices.
  useEffect(() => {
    if (acceptanceEventId)
      void queryClient.invalidateQueries({
        queryKey: roomMiraConsentKey(meetingId),
      });
  }, [acceptanceEventId, meetingId, queryClient]);

  useMiraControlHost(meetingId, () => setOpen(true));
  const { mutate: choose } = mira.choose;
  const choicePrompt = useMiraChoicePrompt({
    meetingId,
    accountId,
    mira,
    deferred: dismissed || !!intent,
    onChoose: () => setOpen(true),
  });
  useRoomMiraFirstJoinNotice({
    meetingId,
    acceptance: active,
    waiting: prompted || intent !== null || choicePrompt,
    onAbout: () => setOpen(true),
  });

  const confirm = useMutation({
    mutationFn: async () => {
      if (!accountId) throw new Error('Mira account is unavailable');
      if (status === 'required') {
        const next = await confirmMeetMiraAccount(meetingId, accountId, locale);
        queryClient.setQueryData(roomMiraConsentKey(meetingId), next);
        void queryClient.invalidateQueries({
          queryKey: miraAccountConfirmationKey(accountId),
        });
      }
      if (intent === 'host') await mira.acceptance.mutateAsync('accept');
      if (intent === 'personal')
        await mira.choose.mutateAsync({ choice: 'on', source: 'toggle' });
    },
    onSuccess: () => {
      setDismissed(false);
      setIntent(null);
    },
  });
  const openDialog = (next: 'host' | 'personal') => {
    confirm.reset();
    focusElsewhere.current = true;
    setOpen(false);
    setIntent(next);
  };
  const dismiss = () => {
    if (intent !== 'host' && active) setDismissed(true);
    setIntent(null);
  };
  if (!active && !data?.canAccept && !session) return null;
  const label = active
    ? t('status_by', { name: active.acceptorName })
    : mira.switchedOff
      ? live('off_for_meet')
      : undefined;
  const personalStatus = data?.pausing
    ? 'pausing'
    : busy
      ? 'turning_on'
      : on
        ? 'status_transcript_paused'
        : 'status_off_for_you';
  return (
    <>
      <RoomMiraChip
        state={
          on || (roomVoice?.voice && !roomVoice.voice.muted)
            ? 'on'
            : busy
              ? 'pausing'
              : 'off'
        }
        title={live('title')}
        label={live('title')}
        description={
          active
            ? `${label}. ${t('room_notice')}`
            : mira.switchedOff
              ? label
              : undefined
        }
        open={open}
        onOpenChange={setOpen}
        triggerRef={trigger}
        onCloseAutoFocus={(event) => {
          if (focusElsewhere.current) event.preventDefault();
          focusElsewhere.current = false;
        }}
      >
        <RoomMiraStatusRow
          on={!!active}
          label={label}
          badge={
            active && (!on || mira.noticeStale) ? t(personalStatus) : undefined
          }
          host={
            data?.canAccept
              ? {
                  disabled:
                    mira.acceptance.isPending || (!active && !canEnable),
                  onChange: (value) =>
                    value
                      ? openDialog('host')
                      : mira.acceptance.mutate('turn_off'),
                }
              : undefined
          }
        />
        {active && <RoomMiraRoomNotice />}
        {active && (
          <label
            htmlFor={choiceId}
            className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
          >
            <AudioLines aria-hidden className="size-4 shrink-0" />
            <span className="flex-1">{t('personal_switch')}</span>
            <Switch
              id={choiceId}
              checked={on}
              disabled={busy || (on ? false : !canEnable || !mira.noticeKnown)}
              onCheckedChange={(value) => {
                if (value && status === 'required') openDialog('personal');
                else {
                  setDismissed(false);
                  choose({ choice: value ? 'on' : 'off', source: 'toggle' });
                }
              }}
            />
          </label>
        )}
        {active && <MiraRoomVoiceSection />}
        {session && !mira.switchedOff && (
          <MiraPrivateEntry
            session={session}
            compact
            onOpen={() => {
              focusElsewhere.current = true;
              trigger.current?.focus();
              setOpen(false);
              session.controls.openConsent();
            }}
          />
        )}
        <RoomMiraFooter
          mode={mira.noticeMode}
          onSettings={
            openSettings && accountId
              ? () => {
                  focusElsewhere.current = true;
                  setOpen(false);
                  openSettings(MIRA_SETTINGS_TAB);
                }
              : undefined
          }
        >
          {active && <ReportMinor mira={mira} />}
        </RoomMiraFooter>
      </RoomMiraChip>
      <MiraConfirmDialog
        open={prompted || intent !== null}
        host={intent === 'host'}
        account={status === 'required'}
        pending={confirm.isPending}
        failed={confirm.isError}
        onConfirm={() => confirm.mutate()}
        onDismiss={dismiss}
        returnFocus={() => trigger.current?.focus()}
      />
    </>
  );
}

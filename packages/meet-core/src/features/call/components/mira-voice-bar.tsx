'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  controlMeetRoomVoice,
  getMeetRoomVoice,
  type MeetRoomVoiceControl,
} from '@tuturuuu/internal-api';
import { Mic, MicOff, PhoneOff, Sparkles } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  MiraBlockedNotice,
  miraSettingBlock,
} from '../../meet-ai-refusal/mira-blocked-notice';
import type { CallState } from '../lib/call-state';

const voiceKey = (meetingId: string, voiceId: string | null) =>
  ['meet-room-voice', meetingId, voiceId] as const;

/**
 * Mira's room voice over the stage. Hosts and co-hosts invite her; once she
 * is in the call everyone sees the live banner and her latest caption, and
 * each person separately chooses whether Mira may hear them. Hosts can mute
 * her, switch between answering when addressed and joining in, or remove her.
 */
export function MiraVoiceBar({
  meetingId,
  state,
  available,
}: {
  meetingId: string;
  state: Pick<CallState, 'miraVoice' | 'miraVoiceCaptions'>;
  /** Room Mira is available in this call. */
  available: boolean;
}) {
  const t = useTranslations('meet.call.miraVoice');
  const client = useQueryClient();
  const voice = state.miraVoice ?? null;
  const key = voiceKey(meetingId, voice?.id ?? null);
  const room = useQuery({
    queryKey: key,
    queryFn: () => getMeetRoomVoice(meetingId),
    enabled: available,
    retry: false,
  });
  const control = useMutation({
    mutationFn: (input: MeetRoomVoiceControl) =>
      controlMeetRoomVoice(meetingId, input),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['meet-room-voice', meetingId] }),
    // A setting block shows its reason and fix in place; anything else
    // keeps the toast.
    onError: (error) => {
      if (!miraSettingBlock(error)) toast.error(t('failed'));
    },
  });
  const blocked =
    control.error && miraSettingBlock(control.error) ? (
      <MiraBlockedNotice
        error={control.error}
        meetingId={meetingId}
        retry={() => control.variables && control.mutate(control.variables)}
      />
    ) : null;
  if (!available || !room.data) return null;
  const { canManage, consented } = room.data;
  const busy = control.isPending;
  if (!voice)
    return canManage ? (
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-col items-center">
        <Button
          size="sm"
          variant="secondary"
          className="pointer-events-auto rounded-full shadow-sm"
          data-testid="meet-mira-voice-invite"
          disabled={busy}
          onClick={() =>
            control.mutate({ action: 'invite', mode: 'addressed' })
          }
        >
          <Sparkles aria-hidden className="size-4" />
          {t('invite')}
        </Button>
        {blocked && (
          <div className="pointer-events-auto mt-2 w-full max-w-xl rounded-2xl border bg-card p-3 text-card-foreground shadow-md">
            {blocked}
          </div>
        )}
      </div>
    ) : null;
  const caption = state.miraVoiceCaptions?.at(-1)?.text;
  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center">
      <section
        aria-label={t('label')}
        data-testid="meet-mira-voice-banner"
        className="pointer-events-auto flex w-full max-w-xl flex-col gap-2 rounded-2xl border bg-card p-3 text-card-foreground shadow-md"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            aria-hidden
            className={cn(
              'size-2.5 rounded-full bg-dynamic-green',
              voice.speaking && 'motion-safe:animate-pulse'
            )}
          />
          <p className="min-w-0 flex-1 font-medium text-sm">
            {t(voice.muted ? 'muted' : voice.speaking ? 'speaking' : 'live')}
          </p>
          <Badge variant="secondary">{t(`mode.${voice.mode}`)}</Badge>
        </div>
        {caption && (
          <p
            className="line-clamp-2 text-muted-foreground text-sm"
            aria-live="polite"
          >
            {caption}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={consented ? 'outline' : 'default'}
            className="rounded-full"
            data-testid="meet-mira-voice-consent"
            disabled={busy}
            onClick={() =>
              control.mutate({
                action: 'consent',
                sessionId: voice.id,
                allowed: !consented,
              })
            }
          >
            {consented ? (
              <MicOff aria-hidden className="size-4" />
            ) : (
              <Mic aria-hidden className="size-4" />
            )}
            {t(consented ? 'stop_hearing' : 'let_hear')}
          </Button>
          {canManage && (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="rounded-full"
                disabled={busy}
                onClick={() =>
                  control.mutate({ action: 'mute', muted: !voice.muted })
                }
              >
                {t(voice.muted ? 'unmute' : 'mute')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="rounded-full"
                disabled={busy}
                onClick={() =>
                  control.mutate({
                    action: 'mode',
                    mode:
                      voice.mode === 'addressed' ? 'proactive' : 'addressed',
                  })
                }
              >
                {t(
                  voice.mode === 'addressed'
                    ? 'switch_proactive'
                    : 'switch_addressed'
                )}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="rounded-full text-destructive"
                disabled={busy}
                onClick={() => control.mutate({ action: 'remove' })}
              >
                <PhoneOff aria-hidden className="size-4" />
                {t('remove')}
              </Button>
            </>
          )}
        </div>
        {blocked}
      </section>
    </div>
  );
}

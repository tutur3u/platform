'use client';

import {
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  Sparkles,
} from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { MiraBlockedNotice } from '../../meet-ai-refusal/mira-blocked-notice';
import {
  type MiraRoomVoiceController,
  type MiraRoomVoiceSnapshot,
  resolveMiraVoicePhase,
  useMiraRoomVoice,
  useMiraRoomVoiceContext,
} from '../hooks/use-mira-room-voice';
import { MiraAvatar } from './mira-profile';

/**
 * Clean, friendly inline Mira voice section rendered inside the header Mira
 * popover so inviting, muting, letting Mira hear you, or removing Mira never
 * floats awkwardly over participants' video tiles.
 */
export function MiraRoomVoiceSection({
  controller: explicitController,
}: {
  controller?: MiraRoomVoiceController | null;
}) {
  const ctxController = useMiraRoomVoiceContext();
  const controller = explicitController ?? ctxController;
  const t = useTranslations('meet.call.miraVoice');
  const liveT = useTranslations('meet.live');

  if (!controller || !controller.available || !controller.loaded) return null;
  const { voice, canManage, consented, busy, blockedError, meetingId } =
    controller;
  const blocked = blockedError ? (
    <MiraBlockedNotice
      error={blockedError}
      meetingId={meetingId}
      retry={controller.retry}
    />
  ) : null;

  if (!voice) {
    if (!canManage) return null;
    return (
      <section
        aria-label={t('section_title')}
        className="space-y-2 border-t pt-2"
      >
        <p className="font-medium text-muted-foreground text-xs">
          {t('section_title')}
        </p>
        <p className="text-muted-foreground text-xs">{t('invite_hint')}</p>
        <Button
          type="button"
          size="sm"
          variant="default"
          className="w-full justify-center pointer-coarse:h-11"
          data-testid="meet-mira-voice-invite"
          disabled={busy}
          onClick={() => controller.invite('addressed')}
        >
          <Sparkles aria-hidden className="size-4" />
          {t('invite')}
        </Button>
        {blocked}
      </section>
    );
  }

  const phase = resolveMiraVoicePhase(voice, {
    canHear: controller.hasSourceSlot,
  });
  const statusLabel =
    phase === 'muted'
      ? liveT('tile_muted_status')
      : phase === 'speaking'
        ? liveT('tile_speaking_status')
        : phase === 'thinking'
          ? liveT('tile_thinking_status')
          : phase === 'hearing-you'
            ? liveT('tile_hearing_status')
            : liveT('tile_listening_status');

  return (
    <section
      aria-label={t('section_title')}
      data-testid="meet-mira-voice-controls"
      className="space-y-2 border-t pt-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-xs">
          <span
            aria-hidden
            className={cn(
              'size-2 shrink-0 rounded-full',
              phase === 'muted'
                ? 'bg-muted-foreground'
                : phase === 'speaking' || phase === 'thinking'
                  ? 'bg-dynamic-purple motion-safe:animate-pulse'
                  : 'bg-dynamic-green'
            )}
          />
          {t('section_title')}
        </span>
        <Badge variant="secondary">{statusLabel}</Badge>
      </div>
      <div className="grid gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={consented ? 'outline' : 'default'}
          className="w-full justify-start pointer-coarse:h-11"
          data-testid="meet-mira-voice-consent"
          aria-pressed={consented}
          disabled={busy}
          onClick={controller.toggleConsent}
        >
          {consented ? (
            <Mic aria-hidden className="size-4 text-dynamic-green" />
          ) : (
            <MicOff aria-hidden className="size-4" />
          )}
          {t(consented ? 'stop_hearing' : 'let_hear')}
        </Button>
        {controller.sourceCapacityReached && (
          <p className="text-muted-foreground text-xs">
            {t('source_capacity')}
          </p>
        )}
        {canManage && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="flex-1 justify-start pointer-coarse:h-11"
              data-testid="meet-mira-voice-pause"
              aria-pressed={voice.muted}
              disabled={busy}
              onClick={controller.toggleMute}
            >
              {voice.muted ? (
                <Play aria-hidden className="size-4" />
              ) : (
                <Pause aria-hidden className="size-4" />
              )}
              {t(voice.muted ? 'resume' : 'pause')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="shrink-0 pointer-coarse:h-11"
              disabled={busy}
              onClick={controller.remove}
            >
              <PhoneOff aria-hidden className="size-4" />
              {t('remove')}
            </Button>
          </div>
        )}
      </div>
      {blocked}
    </section>
  );
}

/** First-class Mira entry (or 1-click host invite row) inside ParticipantsPanel. */
export function MiraParticipantsRow({
  miraActive,
  canManage,
  queryMatches,
}: {
  miraActive: boolean;
  canManage: boolean;
  queryMatches: boolean;
}) {
  const controller = useMiraRoomVoiceContext();
  const callT = useTranslations('meet.call');
  const vt = useTranslations('meet.call.miraVoice');
  const liveT = useTranslations('meet.live');

  if (!queryMatches) return null;

  const voice = controller?.voice ?? null;
  if (miraActive || voice) {
    const phase = voice
      ? resolveMiraVoicePhase(voice, {
          canHear: controller?.hasSourceSlot === true,
        })
      : 'listening';
    const subtitle = voice
      ? phase === 'muted'
        ? liveT('tile_muted_status')
        : phase === 'speaking'
          ? liveT('tile_speaking_status')
          : phase === 'thinking'
            ? liveT('tile_thinking_status')
            : phase === 'hearing-you'
              ? liveT('tile_hearing_status')
              : liveT('tile_listening_status')
      : callT('official_assistant');

    return (
      <div
        data-testid="participants-mira-row"
        className="flex min-h-12 items-center gap-3 rounded-lg border border-dynamic-purple/20 bg-dynamic-purple/5 px-2.5 py-1.5"
      >
        <div className="relative shrink-0">
          <MiraAvatar size={32} />
          <span
            aria-hidden
            className={cn(
              'absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background',
              phase === 'muted'
                ? 'bg-muted-foreground'
                : phase === 'speaking' || phase === 'thinking'
                  ? 'bg-dynamic-purple motion-safe:animate-pulse'
                  : 'bg-dynamic-green'
            )}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium text-sm">Mira</span>
            <Badge variant="secondary">{liveT('tile_ai_badge')}</Badge>
          </div>
          <p className="truncate text-muted-foreground text-xs">{subtitle}</p>
        </div>
        {voice && controller && (canManage || controller.canManage) && (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7 pointer-coarse:size-10"
              aria-label={vt(voice.muted ? 'resume' : 'pause')}
              title={vt(voice.muted ? 'resume' : 'pause')}
              aria-pressed={voice.muted}
              disabled={controller.busy}
              onClick={controller.toggleMute}
            >
              {voice.muted ? (
                <Play aria-hidden className="size-4" />
              ) : (
                <Pause aria-hidden className="size-4" />
              )}
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7 pointer-coarse:size-10"
              aria-label={vt('remove')}
              title={vt('remove')}
              disabled={controller.busy}
              onClick={controller.remove}
            >
              <PhoneOff aria-hidden className="size-4 text-destructive" />
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (controller?.available && controller.loaded && controller.canManage) {
    return (
      <div
        data-testid="participants-mira-invite"
        className="flex min-h-12 min-w-0 items-center gap-3 rounded-lg border border-dashed bg-muted/30 px-2.5 py-1.5"
      >
        <span aria-hidden className="shrink-0">
          <MiraAvatar size={28} />
        </span>
        <div className="min-w-0 flex-1">
          <span className="block truncate font-medium text-sm">Mira</span>
          <span className="line-clamp-2 text-muted-foreground text-xs">
            {vt('invite_hint')}
          </span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 pointer-coarse:h-10"
          disabled={controller.busy}
          onClick={() => controller.invite('addressed')}
        >
          <Sparkles aria-hidden className="size-3.5" />
          {vt('invite')}
        </Button>
      </div>
    );
  }

  return null;
}

/** Standalone inline wrapper for testing or direct embedding without context. */
export function MiraVoiceBar({
  meetingId,
  state,
  available,
}: {
  meetingId: string;
  state: { miraVoice?: MiraRoomVoiceSnapshot | null };
  available: boolean;
}) {
  const controller = useMiraRoomVoice({
    meetingId,
    voice: state.miraVoice,
    available,
  });
  return <MiraRoomVoiceSection controller={controller} />;
}

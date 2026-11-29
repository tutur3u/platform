'use client';

import {
  Check,
  Copy,
  LogOut,
  Mic,
  Users,
  Volume2,
  VolumeX,
} from '@tuturuuu/icons';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';

function groupErrorKey(error: string | null) {
  switch (error) {
    case 'invalid_code':
      return 'error_invalid_code';
    case 'same_room_rate_limited':
      return 'error_rate_limited';
    case 'same_room_group_limit':
    case 'same_room_member_limit':
      return 'error_limit';
    case 'same_room_audio_disabled':
      return 'error_unavailable';
    case 'same_room_audio_staff_only':
      return 'error_staff_only';
    default:
      return error ? 'error_generic' : null;
  }
}

export function SameRoomGroupSection({
  audio,
  participants,
  selfUserId,
  viewer = false,
  busy = false,
  onUseMicrophone,
}: {
  audio: ReturnType<typeof useSharedRoomAudio>;
  participants: Record<string, MeetRealtimePresence>;
  selfUserId: string | null;
  viewer?: boolean;
  busy?: boolean;
  onUseMicrophone: () => void;
}) {
  const t = useTranslations('meet.call.same_room_audio');
  const callT = useTranslations('meet.call');
  const codeInputId = useId();
  const [codeInput, setCodeInput] = useState('');
  const [copied, setCopied] = useState(false);

  const errorKey = groupErrorKey(audio.groupError);
  const disabled = busy || audio.groupBusy;
  const displayName = (id: string) =>
    participants[id]?.displayName ?? callT('guest');

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API can be blocked in restricted frames; code stays selectable.
    }
  };

  // State 1: Late-joiner / detected room prompt ("Joining from the same room as X?")
  if (audio.sameRoomMembership === 'none' && audio.lateJoinerPrompt) {
    const prompt = audio.lateJoinerPrompt;
    return (
      <div className="space-y-3" role="status">
        <div className="space-y-1">
          <h2 className="font-semibold text-sm">
            {t('join_prompt_title', { name: prompt.peerName })}
          </h2>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {t('join_prompt_description')}
          </p>
        </div>
        {errorKey && (
          <p role="alert" className="text-destructive text-xs">
            {t(errorKey)}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => void audio.joinGroup(prompt.group.code)}
          >
            <Users className="size-4" aria-hidden="true" />
            {t('join_group_action')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              audio.dismissLateJoinerPrompt();
              if (audio.mode === 'protected') onUseMicrophone();
            }}
          >
            {audio.mode === 'protected'
              ? callT('audio_use_microphone')
              : t('not_same_room_action')}
          </Button>
        </div>
      </div>
    );
  }

  // State 2: Active same-room group member (primary or companion)
  if (audio.sameRoomGroup && audio.sameRoomMembership !== 'none') {
    const group = audio.sameRoomGroup;
    const isPrimary = audio.sameRoomMembership === 'primary';
    const primaryName = displayName(group.primaryUserId);
    return (
      <div className="space-y-3">
        <div
          className="space-y-1.5"
          role={audio.failoverNotice ? 'status' : undefined}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-sm">{t('title')}</h2>
            <Badge variant={isPrimary ? 'success' : 'warning'}>
              {isPrimary ? (
                <Volume2 className="size-3" aria-hidden="true" />
              ) : (
                <VolumeX className="size-3" aria-hidden="true" />
              )}
              {isPrimary ? t('primary_badge') : t('companion_badge')}
            </Badge>
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {audio.failoverNotice
              ? t('failover_notice')
              : isPrimary
                ? t('primary_description')
                : t('companion_description', { name: primaryName })}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 px-2.5 py-2">
          <div className="min-w-0">
            {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- pin-2c follow-up: design-preserving refactor */}
            <p className="text-muted-foreground text-[11px]">
              {t('code_label')}
            </p>
            <p className="select-all font-mono font-semibold text-sm tracking-wider">
              {group.code}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={t('copy_code_action')}
            onClick={() => void copyCode(group.code)}
          >
            {copied ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            <span className="text-xs">
              {copied ? t('code_copied') : t('copy_code_action')}
            </span>
          </Button>
        </div>

        <div className="space-y-1">
          <p className="font-medium text-muted-foreground text-xs">
            {t('members_label', { count: group.memberUserIds.length })}
          </p>
          <ul className="max-h-28 space-y-1 overflow-y-auto text-xs">
            {group.memberUserIds.map((memberId) => {
              const name = displayName(memberId);
              const memberIsPrimary = memberId === group.primaryUserId;
              return (
                <li
                  key={memberId}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 truncate">
                    {memberId === selfUserId ? t('member_you', { name }) : name}
                  </span>
                  {memberIsPrimary && (
                    <Badge variant="secondary">{t('member_primary_tag')}</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {errorKey && (
          <p role="alert" className="text-destructive text-xs">
            {t(errorKey)}
          </p>
        )}

        <div className="flex flex-col gap-2">
          {!isPrimary && !viewer && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void audio.claimPrimary()}
            >
              <Volume2 className="size-4" aria-hidden="true" />
              {t('use_this_device_action')}
            </Button>
          )}
          {isPrimary && audio.failoverNotice && (
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={onUseMicrophone}
            >
              <Mic className="size-4" aria-hidden="true" />
              {callT('audio_use_microphone')}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => void audio.leaveGroup()}
          >
            <LogOut className="size-4" aria-hidden="true" />
            {t('leave_group_action')}
          </Button>
        </div>
      </div>
    );
  }

  // State 3: Not in a same-room group — offer pairing code create/join
  return (
    <div className="space-y-3 border-border border-t pt-3">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-xs">{t('title')}</h3>
          <Badge variant="secondary">{t('staff_trial_badge')}</Badge>
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {t('description')}
        </p>
      </div>

      {audio.availableGroups.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {audio.availableGroups.map((group) => (
            <Button
              key={group.code}
              type="button"
              size="sm"
              variant="secondary"
              disabled={disabled}
              onClick={() => void audio.joinGroup(group.code)}
            >
              <Users className="size-4" aria-hidden="true" />
              {t('join_existing_action', {
                name: displayName(group.primaryUserId),
              })}
            </Button>
          ))}
        </div>
      )}

      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full"
        disabled={disabled}
        onClick={() => void audio.createGroup()}
      >
        <Users className="size-4" aria-hidden="true" />
        {t('start_group_action')}
      </Button>

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void audio.joinGroup(codeInput).then((result) => {
            if (result.ok) setCodeInput('');
          });
        }}
      >
        <label htmlFor={codeInputId} className="block font-medium text-xs">
          {t('code_label')}
        </label>
        <div className="flex gap-2">
          <Input
            id={codeInputId}
            value={codeInput}
            onChange={(event) => {
              setCodeInput(event.target.value);
              if (audio.groupError) audio.clearGroupError();
            }}
            placeholder={t('code_placeholder')}
            autoComplete="off"
            spellCheck={false}
            maxLength={10}
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="h-8 font-mono text-xs uppercase"
            aria-invalid={Boolean(errorKey)}
            aria-describedby={errorKey ? `${codeInputId}-error` : undefined}
          />
          <Button type="submit" size="sm" disabled={disabled}>
            {t('join_code_action')}
          </Button>
        </div>
        {errorKey && (
          <p
            id={`${codeInputId}-error`}
            role="alert"
            className="text-destructive text-xs"
          >
            {t(errorKey)}
          </p>
        )}
      </form>
    </div>
  );
}

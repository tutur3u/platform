'use client';
import { AudioLines, Info, LockKeyhole } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { LiveVoiceSelect } from '../../live-assistant/live-voice-select';
import { MiraAdultNotice } from '../../live-assistant/mira-adult-notice';
import {
  MiraPermissionsCard,
  type MiraPermissionsProps,
} from './mira-permissions-card';
import { MiraPrivateShareChip } from './mira-private-share';

function VoiceSettings({ locked }: { locked: boolean }) {
  const t = useTranslations('meet.live');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 rounded-full pointer-coarse:size-11 text-muted-foreground"
          aria-label={t('voice')}
        >
          <AudioLines aria-hidden className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-60">
        <LiveVoiceSelect locked={locked} />
      </PopoverContent>
    </Popover>
  );
}

function AssistantInfo({
  permissions,
  onOpenChange,
}: {
  permissions?: MiraPermissionsProps;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations('meet.live');
  const tm = useTranslations('meet.call.miraEverywhere.tutor');
  const ta = useTranslations('meet.call.miraEverywhere.tutor.assistant');
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 rounded-full pointer-coarse:size-11 text-muted-foreground"
          aria-label={ta('info')}
        >
          <Info aria-hidden className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[70dvh] w-80 space-y-3 overflow-y-auto text-sm"
      >
        <p className="text-pretty">
          {t('private_mic_hint')} {tm('privacyDetail')}
        </p>
        <MiraPermissionsCard
          {...permissions}
          className="border-0 bg-transparent p-0"
        />
        <MiraAdultNotice />
        <a
          className="inline-block text-muted-foreground text-xs underline"
          href="https://tuturuuu.com/privacy"
          target="_blank"
          rel="noreferrer"
        >
          {t('phase_legal')}
        </a>
      </PopoverContent>
    </Popover>
  );
}

/** The private caption on the left; voice and the full explanation on the right. */
export function PersonalChatToolbar({
  voice,
  voiceLocked,
  permissions,
  onInfoOpenChange,
}: {
  voice: boolean;
  voiceLocked: boolean;
  permissions?: MiraPermissionsProps;
  onInfoOpenChange?: (open: boolean) => void;
}) {
  const ta = useTranslations('meet.call.miraEverywhere.tutor.assistant');
  return (
    <div className="flex items-center gap-1 px-3 pt-1">
      <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <LockKeyhole aria-hidden className="size-3.5" />
        {ta('private')}
      </span>
      <div className="ms-auto flex items-center">
        {voice && <VoiceSettings locked={voiceLocked} />}
        <AssistantInfo
          permissions={permissions}
          onOpenChange={onInfoOpenChange}
        />
      </div>
    </div>
  );
}

/**
 * The redesigned panel's privacy line: what Mira may do, and a chip with a
 * one-tap revoke while this person shares notes with their Private Mira.
 */
export function PersonalChatPrivacyRow({
  summary,
  permissions,
}: {
  summary: string;
  permissions: MiraPermissionsProps;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-1">
        <p className="flex-1 text-pretty text-muted-foreground text-xs">
          {summary}
        </p>
        <AssistantInfo permissions={permissions} />
      </div>
      {permissions.privateShare?.enabled && (
        <MiraPrivateShareChip share={permissions.privateShare} />
      )}
    </div>
  );
}

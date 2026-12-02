'use client';

import {
  Coins,
  Cpu,
  ExternalLink,
  Link2,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useOpenCallSettings } from '../call/components/call-settings-link';
import { useMiraEnableOpener } from '../live-assistant/mira-enable-request';
import { MiraRequestFixButton } from '../live-assistant/mira-request-fix-button';
import { MIRA_SETTINGS_TAB } from '../live-assistant/use-mira-audience';
import type { RefusalAction } from './refusal-copy';
import type { MeetAiRefusal } from './refusal-types';

/** Flows a surface already owns; a missing handler leaves the line alone. */
export type RefusalHandlers = {
  onConsent?: () => void;
  onConfirmAccount?: () => void;
  onDataConsent?: () => void;
  /** Opens the meeting AI model settings. */
  onPickModel?: () => void;
  /** Opens the meeting AI credit source picker. */
  onSwitchSource?: () => void;
  /** Asks the Mira attendee to join the meeting. */
  onRequestAttendee?: () => void;
};

/** The meeting link a member sends to the workspace owner. */
function meetingLink() {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}`;
}

export function RefusalAction({
  action,
  refusal,
  meetingId,
  handlers,
  onFixed,
}: {
  action: Exclude<RefusalAction, 'retry' | null>;
  refusal: MeetAiRefusal;
  meetingId?: string;
  handlers: RefusalHandlers;
  /** Repeats the refused request once Mira is turned on in place. */
  onFixed?: () => void;
}) {
  const t = useTranslations('meet.ai_refusal');
  const openEnable = useMiraEnableOpener();
  const openSettings = useOpenCallSettings();
  const openMiraSettings = openSettings
    ? () => openSettings(MIRA_SETTINGS_TAB)
    : undefined;
  // Requests post in the call's chat, so they need a call.
  if (action === 'request_fix')
    return openEnable ? <MiraRequestFixButton /> : null;
  if (action === 'top_up')
    return (
      <Button asChild type="button" size="sm">
        <a href={refusal.billingPath} target="_blank" rel="noreferrer">
          <ExternalLink aria-hidden className="size-4" />
          {t('top_up')}
        </a>
      </Button>
    );
  if (action === 'open_meet_settings') {
    if (!refusal.settingsPath) return null;
    return (
      <Button asChild type="button" size="sm">
        <a href={refusal.settingsPath} target="_blank" rel="noreferrer">
          <ExternalLink aria-hidden className="size-4" />
          {t('open_meet_settings')}
        </a>
      </Button>
    );
  }
  if (action === 'enable' || action === 'accept_terms') {
    const label = action === 'enable' ? t('enable') : t('accept_terms');
    const Icon = action === 'enable' ? Sparkles : ShieldCheck;
    if (openEnable)
      return (
        <Button
          type="button"
          size="sm"
          data-testid="meet-mira-quick-fix"
          data-fix="accept"
          onClick={() =>
            openEnable({
              meetingId,
              reason: 'workspace',
              ...(onFixed ? { onEnabled: async () => onFixed() } : {}),
            })
          }
        >
          <Icon aria-hidden className="size-4" />
          {label}
        </Button>
      );
    if (!refusal.enablePath) return null;
    return (
      <Button asChild type="button" size="sm">
        <a href={refusal.enablePath} target="_blank" rel="noreferrer">
          <Icon aria-hidden className="size-4" />
          {label}
        </a>
      </Button>
    );
  }
  if (action === 'copy_link')
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(meetingLink());
            toast.success(t('link_copied'));
          } catch {
            toast.error(t('link_copy_failed'));
          }
        }}
      >
        <Link2 aria-hidden className="size-4" />
        {t('copy_link')}
      </Button>
    );
  const flow = {
    consent: [handlers.onConsent, LockKeyhole, 'turn_on'],
    confirm_account: [handlers.onConfirmAccount, UserCheck, 'confirm_account'],
    data_consent: [handlers.onDataConsent, ShieldCheck, 'review_data_consent'],
    request_attendee: [
      handlers.onRequestAttendee,
      Sparkles,
      'request_attendee',
    ],
    pick_model: [handlers.onPickModel ?? openMiraSettings, Cpu, 'pick_model'],
    switch_source: [handlers.onSwitchSource, Coins, 'switch_source'],
  } as const;
  const [handler, Icon, label] = flow[action];
  if (!handler) return null;
  return (
    <Button type="button" size="sm" variant="outline" onClick={handler}>
      <Icon aria-hidden className="size-4" />
      {t(label)}
    </Button>
  );
}

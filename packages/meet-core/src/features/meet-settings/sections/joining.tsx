'use client';

import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { EventModeSetting } from '../../call/components/event-mode-setting';
import { useScenarioGuardrails } from '../../call/scenario-room/scenario-room-context';
import { NumberSetting, SwitchSetting } from '../setting-rows';
import { useSettingSource } from '../setting-source';
import type { MeetSettingsSurface } from '../surface';

/** The most people any meeting may hold. */
const PLATFORM_MAXIMUM = 100;

export function JoiningSettings({ call }: MeetSettingsSurface) {
  const t = useTranslations('meet.settings');
  const { scope, maximum, reason } = useSettingSource();
  // Scenario rooms never publish a link preview.
  const scenario = useScenarioGuardrails();
  const room = scope === 'meeting' ? call?.room : undefined;
  const expiry = room?.state.settings.eventModeExpiresAt;
  const activeUntil =
    expiry !== undefined &&
    expiry > Date.now() + (room?.state.settingsClockSkew ?? 0)
      ? expiry
      : undefined;
  const limit = scope === 'meeting' ? maximum : undefined;
  return (
    <>
      <SettingsSection title={t('sections.admission')}>
        <SwitchSetting setting="skipLobby" />
        <SwitchSetting setting="allowAnonymousGuests" />
        {!(scenario && scope === 'meeting') && (
          <SwitchSetting setting="publicLinkPreview" />
        )}
        <SwitchSetting setting="admissionClosed" />
        {/* Only staff hosts are offered event mode, so others never see it. */}
        {room && reason('eventMode') === null && (
          <EventModeSetting room={room} activeUntil={activeUntil} />
        )}
      </SettingsSection>
      <SettingsSection title={t('sections.size')}>
        <NumberSetting
          setting="maxParticipants"
          min={1}
          max={limit ?? PLATFORM_MAXIMUM}
          empty={limit}
          placeholder={t('options.plan_limit')}
          hint={limit ? t('hints.maxParticipants', { maximum: limit }) : null}
        />
        <SwitchSetting setting="viewersByDefault" />
      </SettingsSection>
    </>
  );
}

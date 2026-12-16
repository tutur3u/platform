'use client';

import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { useScenarioGuardrails } from '../../call/scenario-room/scenario-room-context';
import { SwitchSetting } from '../setting-rows';
import { useSettingSource } from '../setting-source';

export function NoteSettings() {
  const t = useTranslations('meet.settings');
  const { scope } = useSettingSource();
  // Scenario notes belong to the facilitator and are never shared.
  const scenario = useScenarioGuardrails();
  return (
    <SettingsSection>
      {scenario && scope === 'meeting' ? (
        <SettingsSectionMessage>{t('scenario_notes')}</SettingsSectionMessage>
      ) : (
        <>
          <SwitchSetting setting="shareNotes" />
          <SwitchSetting setting="shareNotesAfterMeeting" />
        </>
      )}
    </SettingsSection>
  );
}

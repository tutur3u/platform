'use client';

import {
  type EffectiveProactiveSettings,
  MEET_ASSISTANT_LANGUAGES,
  MEET_PROACTIVE_SETTING_KEYS,
  type MeetAssistantLanguage,
  resolveMeetAssistantLanguage,
} from '@tuturuuu/realtime/meet';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useLocale, useTranslations } from 'next-intl';
import { ProactiveMiraFields } from '../../call/components/proactive-mira-fields';
import { useScenarioGuardrails } from '../../call/scenario-room/scenario-room-context';
import { assistantLanguageLabel } from '../../live-assistant/assistant-language-setting';
import { MiraAudienceSettings } from '../../live-assistant/mira-audience-settings';
import { RoomAiSettings } from '../../meeting-ai-settings/room-ai-settings';
import { SelectSetting, SwitchSetting } from '../setting-rows';
import { useSettingSource } from '../setting-source';
import type { MeetSettingsSurface } from '../surface';

const HOST_LANGUAGE = 'host';

function RoomLanguage() {
  const t = useTranslations('meet.settings');
  const locale = useLocale();
  const { scope } = useSettingSource();
  const languages = MEET_ASSISTANT_LANGUAGES.map(({ code }) => ({
    value: code,
    label: assistantLanguageLabel(code, locale),
  }));
  // A workspace may leave the language to each host; a meeting always has one.
  const defaults = scope === 'workspace';
  return (
    <SelectSetting
      setting="assistantLanguage"
      value={({ assistantLanguage }) =>
        defaults
          ? (assistantLanguage ?? HOST_LANGUAGE)
          : resolveMeetAssistantLanguage(assistantLanguage, locale)
      }
      options={
        defaults
          ? [
              { value: HOST_LANGUAGE, label: t('options.host_language') },
              ...languages,
            ]
          : languages
      }
      onChange={(next) => ({
        assistantLanguage:
          next === HOST_LANGUAGE ? undefined : (next as MeetAssistantLanguage),
      })}
    />
  );
}

function MiraAnswers() {
  const t = useTranslations('meet.settings');
  const call = useTranslations('meet.call');
  const { scope, values, reason, save, explain, supports } = useSettingSource();
  // Scenario rooms refuse proactive Mira, so they say so instead.
  const scenario = useScenarioGuardrails();
  const { own, noticeId } = explain('miraProactive');
  const why = own && t(`reasons.${own}`);
  if (scenario && scope === 'meeting')
    return (
      <SettingsSection title={t('sections.mira_answers')}>
        <SettingsSectionMessage>
          {call('mira_proactive_scenario_off')}
        </SettingsSectionMessage>
      </SettingsSection>
    );
  if (!values)
    return (
      <SettingsSection title={t('sections.mira_answers')}>
        <SettingsSectionMessage>{why ?? t('unknown')}</SettingsSectionMessage>
      </SettingsSection>
    );
  return (
    <SettingsSection
      title={t('sections.mira_answers')}
      description={why ?? undefined}
    >
      <ProactiveMiraFields
        values={
          Object.fromEntries(
            MEET_PROACTIVE_SETTING_KEYS.map((key) => [key, values[key]])
          ) as EffectiveProactiveSettings
        }
        basic={!supports('miraProactiveOptions')}
        disabled={reason('miraProactive') !== null}
        describedBy={noticeId}
        onChange={save}
      />
    </SettingsSection>
  );
}

export function RoomMiraSettings({
  meeting,
  workspace,
  account,
}: MeetSettingsSurface) {
  const { scope, supports } = useSettingSource();
  return (
    <>
      {supports('assistantLanguage') && (
        <SettingsSection>
          {scope === 'workspace' && <SwitchSetting setting="roomMiraEnabled" />}
          <RoomLanguage />
        </SettingsSection>
      )}
      <MiraAnswers />
      {account && workspace && <MiraAudienceSettings wsId={workspace.id} />}
      {scope === 'meeting' && meeting && account && (
        <RoomAiSettings
          meetingId={meeting.id}
          wsId={workspace?.id}
          isHost={meeting.host}
        />
      )}
    </>
  );
}

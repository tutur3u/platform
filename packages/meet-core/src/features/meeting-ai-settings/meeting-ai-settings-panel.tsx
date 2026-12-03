'use client';

import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { MeetAiRefusalState } from '../meet-ai-refusal/meet-ai-refusal-state';
import { structuredMeetAiRefusal } from '../meet-ai-refusal/refusal-from-error';
import { MEET_AI_TASKS } from './ai-settings-contract';
import { CreditSourceField } from './credit-source-field';
import { LiveModelRow } from './live-model-row';
import { TaskModelField } from './task-model-field';
import {
  useMeetAiSettings,
  useUpdateMeetAiSettings,
} from './use-meet-ai-settings';

/**
 * Host and owner controls for meeting AI: who pays, and which model each
 * task uses. Refusals the settings report show the same fix actions as
 * every other Meet AI surface.
 */
export function MeetingAiSettingsPanel({
  meetingId,
  wsId,
  canManage,
}: {
  meetingId: string;
  wsId?: string;
  canManage: boolean;
}) {
  const t = useTranslations('meet.ai_settings');
  const settings = useMeetAiSettings(meetingId, canManage);
  const update = useUpdateMeetAiSettings(meetingId);
  const firstModel = useRef<HTMLButtonElement>(null);
  const creditPicker = useRef<HTMLButtonElement>(null);
  if (!canManage || settings.data?.canManage === false) return null;

  if (settings.isPending)
    return (
      <SettingsSection title={t('title')}>
        <LoadingRegion srLabel={t('loading')}>
          <Skeleton aria-hidden="true" className="h-24 w-full" />
        </LoadingRegion>
      </SettingsSection>
    );

  if (settings.isError)
    return (
      <SettingsSection title={t('title')}>
        <SettingsSectionMessage
          tone="error"
          role="alert"
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => void settings.refetch()}
            >
              {t('retry')}
            </Button>
          }
        >
          {t('load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );

  const data = settings.data;
  const saveRefusal = update.isError
    ? structuredMeetAiRefusal(update.error)
    : null;
  const refusal = saveRefusal ?? data.refusal;
  return (
    <SettingsSection title={t('title')}>
      <CreditSourceField
        settings={data}
        disabled={update.isPending}
        triggerRef={creditPicker}
        onChange={(creditSource) => update.mutate({ creditSource })}
      />
      {MEET_AI_TASKS.map((task, index) => (
        <TaskModelField
          key={task}
          task={task}
          settings={data}
          disabled={update.isPending}
          triggerRef={index === 0 ? firstModel : undefined}
          onChange={(model) => update.mutate({ models: { [task]: model } })}
        />
      ))}
      <LiveModelRow />
      {update.isError && !saveRefusal && (
        <SettingsSectionMessage tone="error" role="alert">
          {t('save_failed')}
        </SettingsSectionMessage>
      )}
      {refusal && (
        <SettingsSectionBlock>
          <MeetAiRefusalState
            refusal={refusal}
            meetingId={meetingId}
            wsId={wsId}
            onPickModel={() => firstModel.current?.focus()}
            onSwitchSource={() => creditPicker.current?.focus()}
          />
        </SettingsSectionBlock>
      )}
    </SettingsSection>
  );
}

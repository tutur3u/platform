'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { SettingsField } from '../../../../ui/src/components/ui/custom/settings-field';
import type { MeetAiSettings, MeetAiTask } from './ai-settings-contract';

const AUTOMATIC = 'automatic';

/** The model one task uses; Automatic is the recommended default. */
export function TaskModelField({
  task,
  settings,
  disabled,
  triggerRef,
  onChange,
}: {
  task: MeetAiTask;
  settings: MeetAiSettings;
  disabled: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  onChange: (model: string | null) => void;
}) {
  const t = useTranslations('meet.ai_settings');
  const current = settings.models[task];
  const eligible = settings.eligibleModels[task];
  const known = !current || eligible.some((model) => model.id === current);
  return (
    <SettingsField label={t(`model_${task}`)} layout="compact">
      {(field) => (
        <Select
          value={known ? (current ?? AUTOMATIC) : AUTOMATIC}
          disabled={disabled}
          onValueChange={(value) =>
            onChange(value === AUTOMATIC ? null : value)
          }
        >
          <SelectTrigger {...field} ref={triggerRef} className="w-full sm:w-64">
            <SelectValue placeholder={t('model_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTOMATIC}>{t('automatic')}</SelectItem>
            {eligible.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </SettingsField>
  );
}

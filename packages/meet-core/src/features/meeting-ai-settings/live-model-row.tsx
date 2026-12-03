'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { useTranslations } from 'next-intl';
import { MEET_LIVE_MODEL_OPTION } from './model-defaults';

/**
 * The Live model Mira voice uses. Read-only: production admits one Live
 * model for Meet, so there is nothing to choose.
 */
export function LiveModelRow() {
  const t = useTranslations('meet.ai_settings');
  return (
    <SettingItemTab
      title={t('model_live')}
      description={t('source_platform')}
      layout="compact"
    >
      <span className="font-medium text-sm">
        {MEET_LIVE_MODEL_OPTION.label}
      </span>
    </SettingItemTab>
  );
}

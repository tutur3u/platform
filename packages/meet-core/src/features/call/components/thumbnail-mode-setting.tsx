import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { useId, useSyncExternalStore } from 'react';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import type { MediaPolicy, SmallModePreference } from '../lib/media-policy';
import { MeetSettingSelect } from './meet-setting-select';

const PREFERENCES: SmallModePreference[] = ['auto', 'on', 'off'];

/** Thumbnail mode: send and receive non-spotlit cameras at low resolution. */
export function ThumbnailModeSetting({ policy }: { policy?: MediaPolicy }) {
  const t = useTranslations('meet.call');
  const id = useId();
  const smallModePreference = useSyncExternalStore(
    policy?.subscribe ?? noSubscribe,
    () => policy?.getSnapshot().smallModePreference ?? 'auto',
    () => 'auto' as const
  );
  if (!policy) return null;
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('thumbnail_mode')}</Label>}
      description={t('thumbnail_mode_hint')}
      controlWidth="md"
    >
      <MeetSettingSelect
        id={id}
        value={smallModePreference}
        placeholder={t('thumbnail_mode')}
        options={PREFERENCES.map((preference) => ({
          value: preference,
          label: t(`thumbnail_mode_${preference}`),
          description: t(`thumbnail_mode_${preference}_description`),
        }))}
        onValueChange={(value) => {
          const next = PREFERENCES.find((entry) => entry === value);
          if (next) policy.setSmallModePreference(next);
        }}
      />
    </SettingItemTab>
  );
}

const noSubscribe = () => () => undefined;

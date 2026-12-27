import { useQuery } from '@tanstack/react-query';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { SettingsColumn } from './column';
import { activityQuery } from './local-queries';
import { NotLoaded } from './not-loaded';

export default function ActivitySettings() {
  const { language, t } = useI18n();
  const vi = language === 'vi';
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const read = useQuery(activityQuery);
  async function change(expanded: boolean) {
    setSaving(true);
    const result = await call('settings.expandActivity', { expanded });
    setFailed(!result.ok || result.value !== expanded);
    await read.refetch();
    setSaving(false);
  }
  return (
    <SettingsColumn>
      {read.data !== undefined && (
        <SettingsSection title={t('place.chatDisplay')}>
          <SettingsRow
            label={
              <label htmlFor={id}>
                {vi
                  ? 'Hiện chi tiết suy nghĩ và công cụ'
                  : 'Show thinking and tool details'}
              </label>
            }
            hint={
              vi
                ? 'Mở sẵn các bước, thời gian và số lượng có sẵn trong phiên này.'
                : 'Expand steps, timings and available counts for this session.'
            }
          >
            <Switch
              id={id}
              checked={read.data}
              disabled={saving || read.isFetching}
              onCheckedChange={(value) => void change(value)}
            />
          </SettingsRow>
        </SettingsSection>
      )}
      <NotLoaded
        isAsking={read.isFetching}
        again={() => {
          setFailed(false);
          void read.refetch();
        }}
      >
        {(read.isError || failed) && t('frame.failed')}
      </NotLoaded>
    </SettingsColumn>
  );
}

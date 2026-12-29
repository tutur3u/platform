import { LocalSection } from './engine-page';
import { useQuery } from '@tanstack/react-query';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { memoryQuery } from './local-queries';
import { NotLoaded } from './not-loaded';

export default function MemorySettings() {
  return (
    <SettingsColumn>
      <LocalSection kind="memory">
        <Values />
      </LocalSection>
    </SettingsColumn>
  );
}
function Values() {
  const { t } = useI18n();
  const read = useQuery(memoryQuery);
  return (
    <>
      {read.data && !read.error && (
        <SettingsSection title={t('memory.chats')}>
          <SettingsRow label={t('memory.use')} hint={t('memory.useHint')}>
            {t(read.data.recall ? 'app.yes' : 'app.no')}
          </SettingsRow>
          <SettingsRow label={t('learning.settings.mode')}>
            {t(`learning.settings.mode.${read.data.mode}`)}
          </SettingsRow>
        </SettingsSection>
      )}
      <NotLoaded isAsking={read.isFetching} again={() => void read.refetch()}>
        {read.isError && t('frame.failed')}
      </NotLoaded>
    </>
  );
}

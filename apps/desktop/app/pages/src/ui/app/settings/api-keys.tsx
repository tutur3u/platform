import { useQuery } from '@tanstack/react-query';
import { SettingsSection } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { LocalSection } from './engine-page';
import { ServiceKeys } from './model-keys';
import { modelsQuery, wordsFor } from './models-calls';
import { NotLoaded } from './not-loaded';
import { ValKey } from './val-key';

const KEPT = {
  keychain: 'aiModels.kept',
  file: 'aiModels.keptInFile',
  never: 'aiModels.keptNever',
  unclear: 'aiModels.keptUnclear',
} as const;

/** Settings, API Keys. The list is there at once, also while the engine starts. */
export default function ApiKeys() {
  return (
    <SettingsColumn>
      <LocalSection kind="api-keys" atOnce>
        <KeyControls />
      </LocalSection>
    </SettingsColumn>
  );
}

export function KeyControls() {
  const { t } = useI18n();
  const { data, error, isFetching, refetch } = useQuery(modelsQuery);
  const words = error && (wordsFor(error.message) ?? 'aiModels.failed');
  return (
    <>
      <SettingsSection
        id="models-keys"
        title={t('aiModels.keys')}
        isTitleHidden
        description={t(KEPT[data ? (data.keys ?? 'unclear') : 'keychain'])}
      >
        {data?.providers?.map((service) => (
          <ServiceKeys key={service.provider} service={service} state={data} />
        ))}
        {data && !data.providers && (
          <p className="p-4 text-sm md:px-5">
            {t('aiModels.key_slots_damaged')}
          </p>
        )}
        {(data ? data.waiting && !data.providers?.length : !error) && (
          <p
            role="status"
            className="p-4 text-muted-foreground text-sm md:px-5"
          >
            {t('aiModels.loadingKeys')}
          </p>
        )}
        <ValKey />
      </SettingsSection>
      <NotLoaded isAsking={isFetching} again={() => void refetch()}>
        {words && t(words)}
      </NotLoaded>
    </>
  );
}

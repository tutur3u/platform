import { LocalSection } from './engine-page';
import { useQuery } from '@tanstack/react-query';
import { SettingsColumn } from './column';
import { ChatModelChoice } from './model-choice';
import { ValKey } from './val-key';
import { ModelKeys } from './model-keys';
import { modelsQuery, useChange, wordsFor } from './models-calls';
import { NotLoaded } from './not-loaded';
import { useI18n } from '../../i18n';

/** Settings, AI models and keys. */
export default function Models() {
  return (
    <SettingsColumn>
      <LocalSection kind="models">
        <ModelControls />
      </LocalSection>
    </SettingsColumn>
  );
}
export function ModelControls() {
  const { t } = useI18n();
  const { data, error, isFetching, refetch } = useQuery(modelsQuery);
  const changing = useChange();
  const words = error && (wordsFor(error.message) ?? 'aiModels.failed');
  return (
    <>
      {data && (
        <>
          <ChatModelChoice state={data} changing={changing} />
          <ModelKeys state={data} changing={changing} />
        </>
      )}
      {!data && !error && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('aiModels.loading')}
        </p>
      )}
      <ValKey />
      <NotLoaded isAsking={isFetching} again={() => void refetch()}>
        {words && t(words)}
      </NotLoaded>
    </>
  );
}

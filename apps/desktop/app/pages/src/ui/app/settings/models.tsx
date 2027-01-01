import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { AiModelsState } from '../../../../../src/shared/ai-models';
import { SettingsSection } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { LocalSection } from './engine-page';
import { LocalModels } from './local-models';
import { SpeechModels } from './speech-models';
import { ModelChoices } from './model-choice';
import {
  type Changing,
  LAST_MODELS,
  models,
  modelsQuery,
  NoState,
  useChange,
  wordsFor,
} from './models-calls';
import { NotLoaded } from './not-loaded';

/** Settings, Models. */
export default function Models() {
  return (
    <SettingsColumn>
      <LocalSection kind="models">
        <ModelControls />
      </LocalSection>
    </SettingsColumn>
  );
}

/** What this Mac knows of the services, their models and the names of keys. */
export function WithModels({
  children,
}: {
  children: (state: AiModelsState, changing: Changing) => ReactNode;
}) {
  const { t } = useI18n();
  const { data, error, isFetching, refetch } = useQuery(modelsQuery);
  const changing = useChange();
  const words = error && (wordsFor(error.message) ?? 'aiModels.failed');
  return (
    <>
      {data && children(data, changing)}
      {!data && !error && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('aiModels.loading')}
        </p>
      )}
      <NotLoaded isAsking={isFetching} again={() => void refetch()}>
        {words && t(words)}
      </NotLoaded>
    </>
  );
}

/** The list of models is asked for as soon as the page is open. */
function CheckModels({
  state,
  changing,
  isQuiet,
}: {
  state: AiModelsState;
  changing: Changing;
  /** The last list is on the page, so only a problem is said. */
  isQuiet: boolean;
}) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  // Each reading of the page has a check of its own.
  const read = client.getQueryState(modelsQuery.queryKey)?.dataUpdatedAt;
  const { error, isFetching, refetch } = useQuery({
    queryKey: ['settings-mac', 'models-check', read],
    queryFn: async () => {
      const result = await models.state();
      // An answer for a page that has read something else meanwhile is dropped.
      if (client.getQueryData(modelsQuery.queryKey) !== state) return null;
      if ('code' in result) throw new NoState(result.code);
      // Kept, this answer would ask for the next check at once, again and again.
      if (result.value.discoveryPending && !result.value.isOff)
        throw new NoState('failed');
      client.setQueryData(LAST_MODELS, result.value);
      client.setQueryData(modelsQuery.queryKey, result.value);
      return null;
    },
    // Between a new answer and its place on the page there is nothing to ask.
    enabled:
      !changing.isBusy && client.getQueryData(modelsQuery.queryKey) === state,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Any reason, also one without words of its own, leaves a way to try again.
  const words =
    error && !isFetching
      ? (wordsFor(error.message) ?? 'aiModels.failed')
      : null;
  if (isQuiet && !words) return null;
  const row = (
    <div className="flex items-center justify-between gap-2 p-4 md:px-5">
      <span className="font-medium text-sm">{t('aiModels.first')}</span>
      {words ? (
        <>
          <span role="alert" className="text-destructive text-sm">
            {t(words)}
          </span>
          <Button
            type="button"
            data-check-models=""
            size="sm"
            variant="ghost"
            disabled={changing.isBusy}
            onClick={() => void refetch()}
          >
            {t('ownHome.again')}
          </Button>
        </>
      ) : (
        <span role="status" className="text-muted-foreground text-sm">
          {language === 'vi'
            ? 'Đang kiểm tra mô hình khả dụng…'
            : 'Checking available models…'}
        </span>
      )}
    </div>
  );
  return (
    <SettingsSection
      id={isQuiet ? 'models-check' : 'models-chat'}
      title={t('aiModels.defaults')}
      isTitleHidden={isQuiet}
    >
      {row}
    </SettingsSection>
  );
}

export function ModelControls() {
  const { t } = useI18n();
  const client = useQueryClient();
  return (
    <WithModels>
      {(state, changing) => {
        const isPending = Boolean(state.discoveryPending && !state.isOff);
        const last = client.getQueryData<AiModelsState>(LAST_MODELS);
        const { models, more, jobs } = (isPending && last) || state;
        const shown = { ...state, models, more, jobs };
        return (
          <>
            {isPending && (
              <CheckModels
                state={state}
                changing={changing}
                isQuiet={last !== undefined}
              />
            )}
            {(!isPending || last) && (
              <ModelChoices state={shown} changing={changing} />
            )}
            {changing.problem && (
              <p role="alert" className="text-destructive text-sm">
                {t(changing.problem)}
              </p>
            )}
            {!state.isOff && (
              <LocalModels away={!isPending || last ? shown : null} />
            )}
            {!state.isOff && <SpeechModels />}
          </>
        );
      }}
    </WithModels>
  );
}

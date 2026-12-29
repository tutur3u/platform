import { LocalSection } from './engine-page';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { SettingsColumn } from './column';
import { ChatModelChoice } from './model-choice';
import { ValKey } from './val-key';
import { ModelKeys } from './model-keys';
import { models, modelsQuery, useChange, wordsFor } from './models-calls';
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
  const { t, language } = useI18n();
  const client = useQueryClient();
  const [checking, setChecking] = useState(false);
  const { data, error, isFetching, refetch } = useQuery(modelsQuery);
  const changing = useChange();
  const words = error && (wordsFor(error.message) ?? 'aiModels.failed');
  return (
    <>
      {data && (
        <>
          {data.discoveryPending && !data.isOff ? (
            <div className="flex items-center justify-between gap-2 p-4">
              <span>{data.chat?.model ?? t('aiModels.first')}</span>
              <Button
                type="button"
                data-check-models=""
                disabled={checking || changing.isBusy}
                onClick={async () => {
                  setChecking(true);
                  const result = await models.state();
                  setChecking(false);
                  if (client.getQueryData(modelsQuery.queryKey) !== data) return;
                  if ('code' in result) changing.setProblem(wordsFor(result.code));
                  else client.setQueryData(modelsQuery.queryKey, result.value);
                }}
              >
                {language === 'vi'
                  ? 'Kiểm tra mô hình khả dụng'
                  : 'Check available models'}
              </Button>
            </div>
          ) : (
            <ChatModelChoice state={data} changing={changing} />
          )}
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

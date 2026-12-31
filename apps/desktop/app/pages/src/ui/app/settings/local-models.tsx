import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { AiModelsState } from '../../../../../src/shared/ai-models';
import { SettingsSection } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { DownloadChoice } from './local-download-choice';
import { DownloadRow } from './local-downloads';
import { ModelRow, ServiceRow } from './local-model-row';
import {
  localModelsQuery,
  localWordsFor,
  useLocalChange,
  useLocalWork,
} from './local-models-calls';
import { IconButton } from './local-row';
import { AwayServices } from './model-services';
import { models, modelsQuery, readModelsAgain } from './models-calls';

/**
 * One list: what is on this Mac, what is under way and what other services
 * offer. The way to one more model is above it.
 */
export function LocalModels({ away }: { away: AiModelsState | null }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { data, error, isFetching, refetch } = useQuery(localModelsQuery);
  const work = useLocalWork(data);
  const changing = useLocalChange();
  const refresh = () => {
    void refetch();
    // Straight to the full list, so the choices above stay where they are.
    void models.state().then((answer) => {
      if ('value' in answer)
        client.setQueryData(modelsQuery.queryKey, answer.value);
      else void readModelsAgain(client);
    });
  };
  const running = data?.services.filter((one) => one.state === 'running') ?? [];
  const isEmpty =
    data !== undefined &&
    work.downloads.length === 0 &&
    data.services.every((one) => one.models.length === 0);
  const words = error && !data ? localWordsFor(error.message) : null;
  return (
    <SettingsSection
      id="models-here"
      title={t('localModels.here')}
      action={
        <div className="flex items-center gap-1">
          {data && running[0] && (
            <DownloadChoice
              service={running[0]}
              state={data}
              {...{ work, changing }}
            />
          )}
          <IconButton label={t('localModels.refresh')} onClick={refresh}>
            <RefreshCw
              aria-hidden="true"
              className={isFetching ? 'motion-safe:animate-spin' : undefined}
            />
          </IconButton>
        </div>
      }
    >
      {!data && (
        <div className="flex min-h-15 items-center justify-between gap-4 px-4 py-3 md:px-5">
          <p
            role={words ? 'alert' : 'status'}
            className={`text-sm ${words ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {t(words ?? 'localModels.loading')}
          </p>
          {words && (
            <Button type="button" size="sm" variant="ghost" onClick={refresh}>
              {t('app.retry')}
            </Button>
          )}
        </div>
      )}
      {work.downloads.map((download) => (
        <DownloadRow
          key={`${download.service}/${download.model}`}
          download={download}
          serviceLabel={
            data?.services.find(({ id }) => id === download.service)?.label ??
            download.service
          }
          changing={changing}
        />
      ))}
      {data &&
        running.flatMap((service) =>
          service.models.map((model) => (
            <ModelRow
              key={`${service.id}/${model.id}`}
              {...{ service, model, work, changing }}
              machine={data.machine}
            />
          ))
        )}
      {isEmpty && (
        <p className="px-4 py-3 text-muted-foreground text-sm md:px-5">
          {t('localModels.about')}
        </p>
      )}
      {data?.services.map((service) => (
        <ServiceRow key={service.id} {...{ service, work, changing }} />
      ))}
      {away && <AwayServices state={away} />}
    </SettingsSection>
  );
}

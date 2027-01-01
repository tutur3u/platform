import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { useId } from 'react';
import type {
  AiModelsState,
  OwnJob,
} from '../../../../../src/shared/ai-models';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import {
  type LocalChanging,
  localModels,
  localModelsQuery,
  useLocalChange,
} from './local-models-calls';
import { ModelSelect } from './model-select';

function Problem({ of, about }: { of: LocalChanging; about: string }) {
  const { t } = useI18n();
  if (of.problem?.about !== about) return null;
  return (
    <span role="alert" className="text-destructive">
      {t(of.problem.words)}
    </span>
  );
}

/** The model for one kind of work, and a line about what that work is. */
function JobRow({
  job,
  name,
  none,
  hint,
  isUnused = false,
  state,
  changing,
}: {
  job: OwnJob;
  name: MessageKey;
  /** The words for no model of its own. */
  none: MessageKey;
  hint?: MessageKey;
  /** No model does this now. What was chosen is kept for later. */
  isUnused?: boolean;
  state: AiModelsState;
  changing: LocalChanging;
}) {
  const { t } = useI18n();
  const id = useId();
  const { data } = useQuery(localModelsQuery);
  const hasProblem = changing.problem?.about === job;
  return (
    <SettingsRow
      label={<span id={id}>{t(name)}</span>}
      hint={
        hasProblem ? (
          <Problem of={changing} about={job} />
        ) : (
          hint &&
          (isUnused ? `${t(hint)} ${t('localModels.needsAi')}` : t(hint))
        )
      }
    >
      <ModelSelect
        labelId={id}
        models={state.models}
        chosen={data && !isUnused ? data.own[job] : null}
        none={t(none)}
        isBusy={changing.isBusy || !data || isUnused}
        choose={(chosen) =>
          void changing.change(job, () => localModels.assign(job, chosen))
        }
      />
    </SettingsRow>
  );
}

/** Both are part of background work, so they have a model only while it has one. */
export function ModelJobs({ state }: { state: AiModelsState }) {
  const { data } = useQuery(localModelsQuery);
  const changing = useLocalChange();
  const isUnused =
    data !== undefined &&
    (state.isPaused ||
      !data.background.running ||
      !data.background.ai ||
      !(data.own.ask ?? state.jobs.ask));
  const none = isUnused ? 'localModels.none' : 'localModels.same';
  return (
    <>
      <JobRow
        {...{ state, changing, none, isUnused, job: 'suggest' }}
        name="aiModels.suggestions"
        hint="localModels.suggestHint"
      />
      <JobRow
        {...{ state, changing, none, isUnused, job: 'connect' }}
        name="aiModels.connections"
        hint="localModels.connectHint"
      />
    </>
  );
}

/** Whether Lumen works without a question, whether a model may help, and which. */
export function BackgroundWork({ state }: { state: AiModelsState }) {
  const { t } = useI18n();
  const id = useId();
  const { data } = useQuery(localModelsQuery);
  const changing = useLocalChange();
  const { isBusy, problem, change } = changing;
  const set = (part: 'running' | 'ai', on: boolean) =>
    void change(part, () => localModels.background(part, on));
  const now = data?.background;
  const hasModel = Boolean(data?.own.ask ?? state.jobs.ask);
  if (state.isPaused) return null;
  return (
    <SettingsSection id="models-background" title={t('aiModels.background')}>
      <SettingsRow
        label={<span id={`${id}-running`}>{t('localModels.running')}</span>}
        hint={
          problem?.about === 'running' ? (
            <Problem of={changing} about="running" />
          ) : (
            t('localModels.runningHint')
          )
        }
      >
        <Switch
          aria-labelledby={`${id}-running`}
          checked={now?.running ?? false}
          disabled={isBusy || !now}
          onCheckedChange={(on) => set('running', on)}
        />
      </SettingsRow>
      {now?.running && (
        <SettingsRow
          label={<span id={`${id}-ai`}>{t('localModels.ai')}</span>}
          hint={
            problem?.about === 'ai' ? (
              <Problem of={changing} about="ai" />
            ) : !hasModel ? (
              t('localModels.aiNone')
            ) : now.held ? (
              t(`localModels.${now.held}`)
            ) : (
              now.waits && t('localModels.waits')
            )
          }
        >
          {now.waits && !now.held && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => set('ai', true)}
            >
              {t('localModels.allow')}
            </Button>
          )}
          <Switch
            aria-labelledby={`${id}-ai`}
            checked={now.ai}
            disabled={isBusy || (!hasModel && !now.ai)}
            onCheckedChange={(on) => set('ai', on)}
          />
        </SettingsRow>
      )}
      {/* Without a model the switch can't be turned on, so one is chosen first. */}
      {now?.running && (now.ai || !hasModel) && (
        <JobRow
          {...{ state, changing, job: 'ask' }}
          name="localModels.backgroundModel"
          none="localModels.none"
        />
      )}
    </SettingsSection>
  );
}

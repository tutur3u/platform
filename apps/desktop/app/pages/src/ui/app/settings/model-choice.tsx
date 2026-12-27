import { Button } from '@tuturuuu/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useId } from 'react';
import type {
  AiModelsState,
  ModelPlace,
  OwnJob,
  ReadyModel,
} from '../../../../../src/shared/ai-models';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { type Changing, models, wordOf } from './models-calls';

const PLACES: readonly ModelPlace[] = ['device', 'unsure', 'network', 'cloud'];
/** Stands for no choice. No service has a name like it. */
const AUTOMATIC = 'automatic';

type Group = { place: ModelPlace; who: string; models: ReadyModel[] };
/** The nearest first, and each service by itself, as it gets the text. */
export const groupsOf = (all: readonly ReadyModel[]): Group[] =>
  PLACES.flatMap((place) => {
    const here = all.filter((one) => one.place === place);
    return [...new Set(here.map(({ provider }) => provider))].map(
      (provider) => {
        const own = here.filter((one) => one.provider === provider);
        return { place, who: own[0]?.label ?? provider, models: own };
      }
    );
  });

const JOBS: readonly { job: OwnJob; name: MessageKey }[] = [
  { job: 'suggest', name: 'aiModels.suggestions' },
  { job: 'connect', name: 'aiModels.connections' },
  { job: 'ask', name: 'aiModels.background' },
];

/** Which model Chat begins with, and what works by itself with another one. */
export function ChatModelChoice({
  state,
  changing: { isBusy, change },
}: {
  state: AiModelsState;
  changing: Changing;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const { chat, jobs, isOff, background } = state;
  const isThere =
    chat === null || state.models.some((one) => wordOf(one) === wordOf(chat));
  // The engine offers no more of a service than its usual one here.
  const isShort = groupsOf(state.models).some(
    ({ place, models: own }) => place === 'cloud' && own.length === 1
  );
  const hint = isShort
    ? `${t('aiModels.firstHint')} ${t('aiModels.oneModel')}`
    : t('aiModels.firstHint');
  const choose = (word: string) => {
    const found = state.models.find((one) => wordOf(one) === word);
    if (!found && word !== AUTOMATIC) return;
    const chosen = found
      ? { provider: found.provider, model: found.model }
      : null;
    void change(() => models.choose(chosen));
  };
  const usedBy = (job: OwnJob) => {
    if (isOff || (job === 'ask' && !background)) return t('aiModels.jobOff');
    const one = jobs[job];
    if (!one) return t('aiModels.noModel');
    const place = t(`aiModels.at.${one.place}`);
    return `${one.model} · ${one.label} · ${place}`;
  };

  return (
    <SettingsSection id="models-chat" title={t('aiModels.chat')}>
      {isOff ? (
        <SettingsRow label={t('aiModels.isOff')} hint={t('aiModels.isOffHint')}>
          <Button
            type="button"
            size="sm"
            disabled={isBusy}
            onClick={() => void change(models.turnOn)}
          >
            {t('aiModels.turnOn')}
          </Button>
        </SettingsRow>
      ) : (
        <SettingsRow
          label={<span id={nameId}>{t('aiModels.first')}</span>}
          hint={isThere ? hint : t('aiModels.notReady')}
        >
          <Select
            value={chat ? wordOf(chat) : AUTOMATIC}
            disabled={isBusy}
            onValueChange={choose}
          >
            <SelectTrigger aria-labelledby={nameId} className="w-64 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTOMATIC}>
                {t('aiModels.automatic')}
              </SelectItem>
              {chat && !isThere && (
                <SelectItem value={wordOf(chat)} disabled>
                  {chat.model}
                </SelectItem>
              )}
              {groupsOf(state.models).map(({ place, who, models: own }) => (
                <SelectGroup key={`${place}/${who}`}>
                  <SelectLabel>
                    {who} · {t(`aiModels.at.${place}`)}
                  </SelectLabel>
                  {own.map((one) => (
                    <SelectItem key={wordOf(one)} value={wordOf(one)}>
                      {one.name ?? one.model}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      )}
      <SettingsRow
        wide
        label={t('aiModels.byItself')}
        hint={t(
          state.isPaused ? 'aiModels.pausedHint' : 'aiModels.byItselfHint'
        )}
      >
        <dl className="grid gap-1 text-sm">
          {JOBS.map(({ job, name }) => (
            <div key={job} className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">{t(name)}</dt>
              <dd className="wrap-anywhere min-w-0">{usedBy(job)}</dd>
            </div>
          ))}
        </dl>
      </SettingsRow>
    </SettingsSection>
  );
}

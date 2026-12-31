import { Button } from '@tuturuuu/ui/button';
import { useId } from 'react';
import type { AiModelsState } from '../../../../../src/shared/ai-models';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { BackgroundWork, ModelJobs } from './model-jobs';
import { ModelSelect } from './model-select';
import { type Changing, models, wordOf } from './models-calls';

/** Which model does what. Chat's own choice changes nothing for the others. */
export function ModelChoices({
  state,
  changing: { isBusy, change },
}: {
  state: AiModelsState;
  changing: Changing;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const { chat, isOff } = state;
  const isThere =
    chat === null || state.models.some((one) => wordOf(one) === wordOf(chat));

  return (
    <>
      <SettingsSection id="models-chat" title={t('aiModels.defaults')}>
        {isOff ? (
          <SettingsRow
            label={t('aiModels.isOff')}
            hint={t('aiModels.isOffHint')}
          >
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
          <>
            <SettingsRow
              label={<span id={nameId}>{t('aiModels.first')}</span>}
              hint={!isThere && t('aiModels.notReady')}
            >
              <ModelSelect
                labelId={nameId}
                models={state.models}
                chosen={chat}
                none={t('aiModels.automatic')}
                isBusy={isBusy}
                choose={(chosen) => void change(() => models.choose(chosen))}
              />
            </SettingsRow>
            <ModelJobs state={state} />
          </>
        )}
      </SettingsSection>
      {!isOff && <BackgroundWork state={state} />}
    </>
  );
}

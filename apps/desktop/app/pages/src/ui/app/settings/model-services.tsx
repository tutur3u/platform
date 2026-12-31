import { ChevronDown } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useId, useState } from 'react';
import type { AiModelsState } from '../../../../../src/shared/ai-models';
import { LOCAL_SERVICES } from '../../../../../src/shared/local-models';
import { useI18n } from '../../i18n';
import { awayServices } from './local-models-calls';
import { LocalRow } from './local-row';

/** The names come from the list that is on the page already, so nobody is asked. */
function AwayService({ label, names }: { label: string; names: string[] }) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  const words = t(isOpen ? 'localModels.hideOf' : 'localModels.showOf', {
    service: label,
  });
  return (
    <LocalRow
      name={label}
      status={
        names.length === 1
          ? t('localModels.oneModel')
          : t('localModels.models', { n: names.length })
      }
      below={
        isOpen && (
          <ul id={id} className="mt-2 space-y-1 text-muted-foreground text-sm">
            {names.map((name) => (
              <li key={name} className="wrap-anywhere">
                {name}
              </li>
            ))}
          </ul>
        )
      }
    >
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={words}
        title={words}
        aria-expanded={isOpen}
        aria-controls={isOpen ? id : undefined}
        onClick={() => setIsOpen(!isOpen)}
      >
        <ChevronDown
          aria-hidden="true"
          className={isOpen ? 'rotate-180' : undefined}
        />
      </Button>
    </LocalRow>
  );
}

/**
 * The services that aren't on this Mac, each with the models it offers. One
 * without a key is on the page for keys.
 */
export function AwayServices({ state }: { state: AiModelsState }) {
  const { t } = useI18n();
  const troubled = state.more.filter(
    ({ provider, need }) =>
      need !== 'key' && !LOCAL_SERVICES.some((id) => id === provider)
  );
  return (
    <>
      {awayServices(state.models).map(({ provider, ...one }) => (
        <AwayService key={provider} {...one} />
      ))}
      {troubled.map(({ provider, label, need }) => (
        <LocalRow
          key={provider}
          name={label}
          status={
            need === 'setup'
              ? t('chat.app.needSetup', { who: label })
              : t('localModels.error')
          }
        >
          <Button asChild size="sm" variant="ghost">
            <a href="#/settings/api-keys">{t('place.apiKeys')}</a>
          </Button>
        </LocalRow>
      ))}
    </>
  );
}

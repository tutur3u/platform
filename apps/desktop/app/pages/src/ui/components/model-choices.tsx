import { useQueries } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';
import { modelTitle } from '../lib/local-model-list';
import { rememberedModel } from '../lib/model-memory';
import type { ProviderInfo } from '../types';
import { ModelPlace } from './chat-model';
import { localStatusQuery } from './model-picker';
import { ProviderMark } from './provider-mark';

/** Enough of one server's models to start with; the picker has them all. */
const EACH = 4;

/** Every model that can answer now, one press each, with where it runs. Nothing is sent before one is pressed. */
export function ModelChoices({ providers, gone, onChoose, onSetup }: {
  providers: ProviderInfo[];
  /** The model picked before, when it cannot answer now. */
  gone?: string;
  onChoose: (provider: string, model: string) => void;
  onSetup: () => void;
}) {
  const { t } = useI18n();
  const installed = useQueries({ queries: providers.map((item) => ({ ...localStatusQuery(item.id), enabled: item.local })) });
  const choices = providers.flatMap((provider, index) => {
    if (!provider.local) {
      const model = rememberedModel(provider.id) || provider.defaultModel;
      return model ? [{ provider, model, title: model }] : [];
    }
    const status = installed[index]?.data;
    return status?.state !== 'running' ? [] : status.models.filter((item) => !item.kind || item.kind === 'chat').slice(0, EACH)
      .map((item) => ({ provider, model: item.id, title: modelTitle(item.id, item) }));
  });
  return (
    <div className="chat-choices" role="group" aria-label={t('bubble.pick')}>
      <p className="font-medium">{gone ? t('bubble.modelAway', { name: gone }) : t('bubble.pick')}</p>
      <p className="text-muted-foreground text-xs">{t('bubble.pickHint')}</p>
      <div>
        {choices.map(({ provider, model, title }) => (
          <button key={`${provider.id} ${model}`} type="button" title={`${provider.label} · ${model}`} data-model-choice={model} onClick={() => onChoose(provider.id, model)}>
            <ProviderMark provider={provider.id} size={16} /><span className="truncate">{title}</span><ModelPlace provider={provider} />
          </button>
        ))}
        <Button type="button" size="sm" variant="ghost" onClick={onSetup}>{t('bubble.allModels')}</Button>
      </div>
    </div>
  );
}

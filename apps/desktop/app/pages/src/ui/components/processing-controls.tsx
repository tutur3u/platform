import { useQuery } from '@tanstack/react-query';
import type { CatalogModel } from '../../model-catalog/types';
import { useId } from 'react';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';
import { useCatalogModels } from '../model-choice-api';
import { metaQuery } from '../queries';
import { LensSelect } from './data-lens';
import { ModelPicker } from './model-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

export interface ProcessingChoice { provider: string; model: string; lensId?: string }

export function processingEstimate(models: CatalogModel[] | undefined, choice: ProcessingChoice, textLength: number, local?: boolean) {
  if (choice.provider === 'sample' || local) return 0;
  const rate = models?.find((item) => item.provider === choice.provider && item.model === choice.model);
  return rate?.input && rate.output
    ? Math.min(35_000, textLength + 1_500) * Number(rate.input) + 4_000 * Number(rate.output) : null;
}

export function ProcessingControls({ choice, change, textLength, requireAI, disabled }: {
  choice: ProcessingChoice; change: (choice: ProcessingChoice) => void; textLength: number; requireAI?: boolean; disabled?: boolean;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const providers = useQuery(metaQuery).data?.providers.filter((item) => item.canAnswer && (item.ready || item.local)) ?? [];
  const provider = providers.find((item) => item.id === choice.provider);
  const models = useCatalogModels(provider?.local === false && choice.provider !== 'sample');
  const cost = processingEstimate(models, choice, textLength, provider?.local);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-start gap-2">
        <LensSelect value={choice.lensId} change={(lensId) => change({ ...choice, lensId })} disabled={disabled} />
        <Select
          value={choice.provider} disabled={disabled}
          onValueChange={(id) => change({ ...choice, provider: id, model: providers.find((item) => item.id === id)?.defaultModel ?? '' })}
        >
          <SelectTrigger className="w-36" aria-label={t('generate.provider')}><SelectValue placeholder={t('generate.provider')} /></SelectTrigger>
          <SelectContent>
            {!requireAI && <SelectItem value="sample">{t('data.manualProcessing')}</SelectItem>}
            {providers.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {provider && <div className="min-w-32 max-w-64 flex-1"><ModelPicker id={id} provider={provider} value={choice.model} onChange={(model) => change({ ...choice, model })} /></div>}
      </div>
      <p className="text-muted-foreground text-xs">
        {cost === null ? t('usage.unknownCost') : t('data.estimatedProcessing', { amount: usd(cost, language) })}
        {provider && !provider.local ? ` · ${t('data.sendsTo', { name: provider.label })}` : ''}
      </p>
    </div>
  );
}

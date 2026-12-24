import type { MindStatus } from '../../mind/types';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';

/** How much background work can use in a day, in words that hold for the model that reads. */
export function useLimitText() {
  const { t, language } = useI18n();
  return ({ ai: { models, priced }, settings: { aiDaily, aiDailyUsd } }: Pick<MindStatus, 'ai' | 'settings'>) => {
    const n = aiDaily.toLocaleString(language);
    if (models.other?.place !== 'cloud') return t('next.limitCount', { n });
    if (!priced) return t('next.limitUnpriced', { n });
    return aiDailyUsd === null ? t('next.limitNoCost', { n }) : t('next.limit', { n, amount: usd(aiDailyUsd, language) });
  };
}

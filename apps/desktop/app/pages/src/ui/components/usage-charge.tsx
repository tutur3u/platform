import type { UsageCharge as Charge } from '../../usage/types';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';

export function UsageCharge({ value }: { value?: Charge }) {
  const { t, language } = useI18n();
  if (!value) return null;
  const tokens = value.totalTokens === null ? '' : t('usage.tokens', { n: new Intl.NumberFormat(language).format(value.totalTokens) });
  const cost = value.costUsd === null ? t('usage.unknownCost') : t(value.atLeast ? 'usage.atLeast' : 'usage.estimate', { amount: usd(value.costUsd, language) });
  return <span className="text-muted-foreground text-xs tabular-nums">{tokens ? `${tokens} · ${cost}` : cost}</span>;
}

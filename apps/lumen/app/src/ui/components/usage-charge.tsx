import { knownCost, type Sum } from '../../usage/charges';
import type { UsageCharge as Charge } from '../../usage/types';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';

export function UsageCharge({ value }: { value?: Charge & Sum }) {
  const { t, language } = useI18n();
  if (!value) return null;
  const tokens = value.totalTokens === null ? '' : t('usage.tokens', { n: new Intl.NumberFormat(language).format(value.totalTokens) });
  const known = knownCost(value);
  const cost = known.cost === null ? t('usage.unknownCost') : t(known.low ? 'usage.atLeast' : 'usage.estimate', { amount: usd(known.cost, language) });
  return <span className="text-muted-foreground text-xs tabular-nums">{tokens ? `${tokens} · ${cost}` : cost}</span>;
}

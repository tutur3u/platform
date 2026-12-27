import type { RecordVersion } from '../../data/history-types';
import { useI18n } from '../i18n';

/** How relevance moved over the last versions, in words. Nothing when it did not. */
export function RelevanceChange({ versions }: { versions: Pick<RecordVersion, 'score'>[] }) {
  const { t, language } = useI18n();
  const scores = versions.slice(0, 30).flatMap(({ score }) => score == null ? [] : [score]);
  if (scores.length < 2) return null;
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  // The newest version comes first.
  const [first, last] = [percent.format(scores.at(-1)!), percent.format(scores[0]!)];
  return first === last ? null : <p className="text-muted-foreground text-sm">{t('history.relevanceChange', { first, last })}</p>;
}

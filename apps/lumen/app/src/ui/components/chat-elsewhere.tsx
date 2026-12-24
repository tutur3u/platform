import { EyeOff } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useQuery } from '@tanstack/react-query';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';

/** Why this answer may not have understood "make that shorter": the one before it stayed out of a limited chat. */
export function AnswerApart({ disabled, onInclude }: { disabled?: boolean; onInclude?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="answer-elsewhere">
      <EyeOff aria-hidden="true" />
      <span>{t('answer.apart')}</span>
      {onInclude && <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 whitespace-normal px-2 py-1 font-normal text-xs" disabled={disabled} onClick={onInclude}>{t('ask.includeLinked')}</Button>}
    </div>
  );
}

/** Which linked records an answer did without, as its chat is limited to some datasets. Only the person sees this. */
export function LinkedElsewhere({ counts, disabled, onInclude }: { counts: Record<string, number>; disabled?: boolean; onInclude?: () => void }) {
  const { t, language, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const number = (n: number) => new Intl.NumberFormat(language).format(n);
  // A dataset that was deleted since has no name any more. Several of them are told as one.
  const names = new Map<string, number>();
  let away = 0;
  for (const [id, n] of Object.entries(counts)) {
    const found = collections?.find((item) => item.id === id);
    if (found) names.set(collectionName(found), (names.get(collectionName(found)) ?? 0) + n);
    else away += n;
  }
  if (!collections) return null;
  const all = [...names, ...(away ? [[t('answer.linkedAway'), away] as const] : [])];
  const total = all.reduce((sum, [, n]) => sum + n, 0);
  if (!total) return null;
  const [name] = all[0]!;
  return (
    <div className="answer-elsewhere" title={t('answer.linkedHint')}>
      <EyeOff aria-hidden="true" />
      <span>{all.length > 1 ? t('answer.linkedMore', { n: number(total), list: all.map(([name, n]) => t('answer.linkedIn', { n: number(n), name })).join(', ') })
        : t(total === 1 ? 'answer.linkedOne' : 'answer.linkedSome', { n: number(total), name })}</span>
      {onInclude && <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 whitespace-normal px-2 py-1 font-normal text-xs" disabled={disabled} onClick={onInclude}>{t('answer.linkedInclude')}</Button>}
    </div>
  );
}

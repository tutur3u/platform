import { Info } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { BenchmarkLanguage, BenchmarkTestSet } from '../../../benchmark/format';
import type { BenchmarkGroup } from '../../../benchmark/published';
import { useI18n } from '../../i18n';

/** What someone has to know before they compare two scores. It stands above them, never behind a click. */
export function Reading({ groups, testSet, language, onLocal }: { groups: readonly BenchmarkGroup[]; testSet: BenchmarkTestSet; language: BenchmarkLanguage; onLocal: () => void }) {
  const { t } = useI18n();
  const results = groups.flatMap(({ entries }) => entries.map(({ result }) => result));
  const cases = testSet.cases[language], hidden = testSet.privateCases[language];
  return (
    <section aria-labelledby="bench-read" className="space-y-2 rounded-xl border bg-card p-4 text-sm">
      <h2 id="bench-read" className="flex items-center gap-2 font-medium"><Info aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />{t('bench.read')}</h2>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
        <li>{t(results.every(({ runs }) => runs === 1) ? 'bench.read.once' : 'bench.read.cases', { cases })}</li>
        <li>{t('bench.read.short')}</li>
        <li>{t('bench.read.small')}</li>
        {new Set(results.map(({ settings }) => settings.reasoning)).size > 1 && <li>{t('bench.read.reasoning')}</li>}
        {hidden > 0 && <li>{t('bench.read.hidden', { hidden, cases })}</li>}
        {!results.some(({ model }) => model.open) && <li>{t('bench.read.local', { picks: t('models.picks') })}{' '}
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onLocal}>{t('bench.read.localLink')}</Button></li>}
      </ul>
      <p className="font-medium">{t('bench.byUs')}</p>
    </section>
  );
}

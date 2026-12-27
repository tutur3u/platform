import { Button } from '@tuturuuu/ui/button';
import { EXAMPLES } from '../../../benchmark/examples';
import type { BenchmarkLanguage, BenchmarkTestSet } from '../../../benchmark/format';
import type { BenchmarkResult } from '../../../benchmark/format';
import { useI18n } from '../../i18n';

const POINTS = ['cases', 'hidden', 'score', 'wrong', 'tie', 'keep', 'unknown'] as const;

/** What someone has to know to compare two scores. */
export function Reading({ results, testSet, language, onLocal }: { results: readonly BenchmarkResult[]; testSet: BenchmarkTestSet; language: BenchmarkLanguage; onLocal: () => void }) {
  const { t, language: shown } = useI18n();
  const cases = testSet.cases[language], hidden = testSet.privateCases[language];
  const reasoned = [...new Set(results.filter(({ settings }) => settings.reasoning && settings.reasoning !== 'off').map(({ model }) => model.name))];
  return (
    <section aria-labelledby="bench-read" className="space-y-2">
      <h3 id="bench-read" className="font-semibold">{t('bench.read')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
        <li>{t(results.every(({ runs }) => runs === 1) ? 'bench.read.once' : 'bench.read.cases', { cases })}</li>
        <li>{t('bench.read.short')}</li>
        <li>{t('bench.read.small')}</li>
        {new Set(results.map(({ settings }) => settings.reasoning !== 'off')).size > 1 && <li>{t('bench.read.reasoning')}</li>}
        {reasoned.length > 0 && <li>{t('bench.read.level')}</li>}
        {reasoned.length > 0 && <li>{t('bench.reasonFirst', { names: new Intl.ListFormat(shown).format(reasoned) })}</li>}
        {results.some(({ model }) => model.open) && <li>{t('bench.speedNote')}</li>}
        {results.some(({ model }) => !model.open) && <li>{t('bench.speedNoteClosed')}</li>}
        {hidden > 0 && <li>{t('bench.read.hidden', { hidden, cases })}</li>}
        {!results.some(({ model }) => model.open) && <li>{t('bench.read.local', { picks: t('models.picks') })}{' '}
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onLocal}>{t('bench.read.localLink')}</Button></li>}
      </ul>
    </section>
  );
}

/** What the chart under the ranking shows, and what it leaves out. */
export function ChartNotes({ results }: { results: readonly BenchmarkResult[] }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="bench-chart-notes" className="space-y-2">
      <h3 id="bench-chart-notes" className="font-semibold">{t('bench.chart.read')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
        <li>{t('bench.chart.line')}</li>
        <li>{t('bench.chart.names')}</li>
        {new Set(results.flatMap(({ cost, cases, runs }) => cost ? [cost.usd / (cases * runs)] : [])).size > 1 && <li>{t('bench.chart.steps')}</li>}
        <li>{t('bench.chart.unmeasured')}</li>
        {new Set(results.map(({ model }) => model.open)).size > 1 && <li>{t('bench.chart.noMemory')}</li>}
      </ul>
    </section>
  );
}

/** How the tests work, and a few of their questions. */
export function Method({ language }: { language: BenchmarkLanguage }) {
  const { t } = useI18n();
  return <>
    <section aria-labelledby="bench-how" className="space-y-2">
      <h3 id="bench-how" className="font-semibold">{t('bench.how')}</h3>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {POINTS.map((name) => <div key={name}>
          <dt className="font-medium">{t(`bench.how.${name}`)}</dt>
          <dd className="text-muted-foreground">{t(`bench.how.${name}Hint`)}</dd>
        </div>)}
      </dl>
    </section>
    <section aria-labelledby="bench-examples" className="space-y-2">
      <h3 id="bench-examples" className="font-semibold">{t('bench.examples')}</h3>
      <ul className="grid gap-2 sm:grid-cols-3">
        {EXAMPLES.filter((item) => item.language === language).map((item) => <li key={item.id} className="space-y-2 rounded-lg bg-muted/50 p-3">
          <h4 className="font-medium">{t(`bench.ex.${item.kind}`)}</h4>
          <dl lang={language} className="space-y-2 text-xs">
            {([['notes', item.notes], ['question', item.question], ['right', item.needs.map((texts) => texts[0]).join(', ')]] as const).map(([name, value]) => <div key={name}>
              <dt className="text-muted-foreground">{t(`bench.ex.${name}`)}</dt>
              <dd className={name === 'right' ? 'font-medium' : undefined}>{value}</dd>
            </div>)}
          </dl>
        </li>)}
      </ul>
    </section>
  </>;
}

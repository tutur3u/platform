import { CircleHelp, EyeOff, History, ListChecks, MessageCircleQuestion, Scale, Split } from '@tuturuuu/icons/lucide';
import { EXAMPLES } from '../../../benchmark/examples';
import type { BenchmarkLanguage } from '../../../benchmark/format';
import { useI18n } from '../../i18n';

const POINTS = [
  ['cases', MessageCircleQuestion], ['hidden', EyeOff], ['score', ListChecks], ['wrong', Split], ['tie', Scale], ['keep', History], ['unknown', CircleHelp],
] as const;

/** How the tests work, and a few of their questions. */
export function Method({ language }: { language: BenchmarkLanguage }) {
  const { t } = useI18n();
  return <>
    <section aria-labelledby="bench-how" className="space-y-3">
      <h2 id="bench-how" className="font-semibold text-lg">{t('bench.how')}</h2>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {POINTS.map(([name, Icon]) => <li key={name} className="flex gap-3 rounded-xl border bg-card p-3">
          <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <h3 className="font-medium text-sm">{t(`bench.how.${name}`)}</h3>
            <p className="text-muted-foreground text-xs">{t(`bench.how.${name}Hint`)}</p>
          </div>
        </li>)}
      </ul>
    </section>
    <section aria-labelledby="bench-examples" className="space-y-3">
      <h2 id="bench-examples" className="font-semibold text-lg">{t('bench.examples')}</h2>
      <ul className="grid gap-2 lg:grid-cols-3">
        {EXAMPLES.filter((item) => item.language === language).map((item) => <li key={item.id} className="space-y-2 rounded-xl border bg-card p-3 text-sm">
          <h3 className="font-medium">{t(`bench.ex.${item.kind}`)}</h3>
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

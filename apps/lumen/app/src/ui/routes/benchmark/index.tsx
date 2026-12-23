import { useQuery } from '@tanstack/react-query';
import { Gauge } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { BenchmarkFile, BenchmarkLanguage } from '../../../benchmark/format';
import { compareResults, newestTestSet, PUBLISHED } from '../../../benchmark/published';
import type { Machine } from '../../../local-ai/machine';
import { EmptyState } from '../../components/empty-state';
import { Page, PageTitle } from '../../components/page';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { machineQuery } from '../../local-ai-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { Method } from './method';
import { Reading } from './reading';
import { ResultsTable } from './results-table';

/** The tests Tuturuuu ran, as shipped with this version. It only reads: nothing here runs a model. */
export function BenchmarkView() {
  const settings = useSettingsNavigation();
  return <Results file={PUBLISHED} machine={useQuery(machineQuery).data} onSetUp={() => settings.open('models')} />;
}

export function Results({ file, machine, onSetUp }: { file: BenchmarkFile; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void }) {
  const { t, language: shown } = useI18n();
  const [language, setLanguage] = useState<BenchmarkLanguage>(shown);
  const [skills, setSkills] = useState<'without' | 'with'>('without');
  const testSet = newestTestSet(file);
  const groups = testSet ? compareResults(file, { testSet: testSet.version, language, skill: skills === 'with' }) : [];
  const shownResults = groups.flatMap(({ entries }) => entries.map(({ result }) => result));
  const reasoned = [...new Set(shownResults.filter(({ settings }) => settings.reasoning && settings.reasoning !== 'off').map(({ model }) => model.name))];
  const setUp = <Button type="button" variant="outline" size="sm" onClick={onSetUp}>{t('bench.setupModels')}</Button>;
  return (
    <Page className="space-y-6 pb-24 md:pb-24">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <PageTitle>{t('bench.title')}</PageTitle>
          <p className="max-w-prose text-muted-foreground text-sm">{t('bench.lead')}</p>
        </div>
        <div className="flex max-w-full flex-wrap gap-2">
          <ViewSwitch label={t('bench.language')} value={language} onChange={setLanguage} options={[{ value: 'en', label: t('bench.lang.en') }, { value: 'vi', label: t('bench.lang.vi') }]} />
          {testSet && <ViewSwitch label={t('bench.skills')} value={skills} onChange={setSkills}
            options={[{ value: 'without', label: t('bench.skills.without') }, { value: 'with', label: t('bench.skills.with') }]} />}
        </div>
      </header>
      {!testSet ? <EmptyState icon={Gauge} title={t('bench.empty')} hint={t('bench.emptyHint')}>{setUp}</EmptyState>
        : !groups.length ? <EmptyState icon={Gauge} title={t('bench.emptyFilter')} hint={t('bench.emptyFilterHint')} />
          : <div className="space-y-3">
            <Reading groups={groups} testSet={testSet} language={language} onLocal={onSetUp} />
            <p className="text-muted-foreground text-sm">{t(shownResults.some(({ model }) => model.open) ? 'bench.speedNote' : 'bench.speedNoteClosed')}
              {reasoned.length > 0 && ` ${t('bench.reasonFirst', { names: new Intl.ListFormat(shown).format(reasoned) })}`}</p>
            <ResultsTable file={file} groups={groups} machine={machine} onSetUp={onSetUp} />
          </div>}
      <Method language={language} />
    </Page>
  );
}

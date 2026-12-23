import { useQuery } from '@tanstack/react-query';
import { Gauge } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import type { BenchmarkFile, BenchmarkLanguage } from '../../../benchmark/format';
import { compareResults, newestTestSet, PUBLISHED, withdrawn } from '../../../benchmark/published';
import type { Machine } from '../../../local-ai/machine';
import { EmptyState } from '../../components/empty-state';
import { Page, PageTitle } from '../../components/page';
import { ViewSwitch } from '../../components/view-switch';
import { useI18n } from '../../i18n';
import { machineQuery } from '../../local-ai-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { Comparison } from './comparison';
import { Method, Reading } from './method';

/** The tests Tuturuuu ran, as shipped with this version. It only reads: nothing here runs a model. */
export function BenchmarkView() {
  const settings = useSettingsNavigation();
  return <Results file={PUBLISHED} machine={useQuery(machineQuery).data} onSetUp={() => settings.open('models')} />;
}

export function Results({ file, machine, onSetUp }: { file: BenchmarkFile; machine?: Pick<Machine, 'memoryBytes' | 'usableBytes'>; onSetUp: () => void }) {
  const { t, language: shown } = useI18n();
  const [language, setLanguage] = useState<BenchmarkLanguage>(shown);
  const [skills, setSkills] = useState<'without' | 'with'>('without');
  const [explaining, setExplaining] = useState(false);
  const testSet = newestTestSet(file);
  const skilled = file.results.some((item) => item.skill && item.testSet === testSet?.version && !withdrawn(file, item.id));
  const groups = testSet ? compareResults(file, { testSet: testSet.version, language, skill: skilled && skills === 'with' }) : [];
  const results = groups.flatMap(({ entries }) => entries.map(({ result }) => result));
  return (
    <Page className="space-y-4 pb-24 md:pb-24">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageTitle>{t('bench.title')}</PageTitle>
          <div className="flex max-w-full flex-wrap gap-2">
            <ViewSwitch label={t('bench.language')} value={language} onChange={setLanguage} options={[{ value: 'en', label: t('bench.lang.en') }, { value: 'vi', label: t('bench.lang.vi') }]} />
            {skilled && <ViewSwitch label={t('bench.skills')} value={skills} onChange={setSkills} options={[{ value: 'without', label: t('bench.skills.without') }, { value: 'with', label: t('bench.skills.with') }]} />}
          </div>
        </div>
        {testSet && <p className="text-muted-foreground text-sm">{t('bench.short')} {t('bench.scope')}{' '}
          <Dialog open={explaining} onOpenChange={setExplaining}>
            <DialogTrigger asChild><Button type="button" variant="link" size="sm" className="h-auto whitespace-normal p-0 text-left">{t('bench.explain')}</Button></DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
              <DialogHeader><DialogTitle>{t('bench.explain')}</DialogTitle><DialogDescription>{t('bench.byUs')} {t('bench.lead')}</DialogDescription></DialogHeader>
              <div className="space-y-5 text-sm">
                <Reading results={results} testSet={testSet} language={language} onLocal={() => { setExplaining(false); onSetUp(); }} />
                <Method language={language} />
              </div>
            </DialogContent>
          </Dialog></p>}
      </header>
      {!testSet ? <>
        <EmptyState icon={Gauge} title={t('bench.empty')} hint={t('bench.emptyHint')}><Button type="button" variant="outline" size="sm" onClick={onSetUp}>{t('bench.setupModels')}</Button></EmptyState>
        <div className="space-y-5 text-sm"><p className="text-muted-foreground">{t('bench.lead')}</p><Method language={language} /></div>
      </> : !groups.length ? <EmptyState icon={Gauge} title={t('bench.emptyFilter')} hint={t('bench.emptyFilterHint')} />
        : <Comparison key={`${language} ${skills}`} file={file} groups={groups} machine={machine} onSetUp={onSetUp} />}
    </Page>
  );
}

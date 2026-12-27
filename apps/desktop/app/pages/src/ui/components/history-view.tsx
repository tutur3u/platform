import { useQuery } from '@tanstack/react-query';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { slides } from '../lib/sliding-mark';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { ExportPreview, type JsonExport } from './export-preview';
import { AuditView } from './insights-audit';
import { LogsView } from './logs-view';
import { PeriodPicker, usePeriod } from './period-picker';
import { workspacesQuery } from './project-settings';

/** What happened on this computer: Lumen's own log, and the audit of every change. */
export function HistoryView({ part, change }: { part?: string; change: (part?: string) => void }) {
  const { t } = useI18n();
  const audit = part === 'audit';
  const { data } = useQuery(workspacesQuery);
  const { workspaces = [], root, current } = data ?? {};
  /** Changes to projects and preferences are kept once, with the first project. */
  const first = workspaces.flatMap((item) => item.projects).find((item) => item.id === root);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Tabs value={audit ? 'audit' : 'logs'} onValueChange={(value) => change(value === 'audit' ? 'audit' : undefined)}>
          <TabsList ref={slides}><TabsTrigger value="logs">{t('logs.title')}</TabsTrigger><TabsTrigger value="audit">{t('insights.tab.audit')}</TabsTrigger></TabsList>
        </Tabs>
        <p className="text-muted-foreground text-sm">{t(audit ? 'history.auditHint' : 'history.logsHint')}</p>
        {audit && first && first.id !== current && <p className="text-muted-foreground text-sm">{t('history.auditElsewhere', { name: first.name })}</p>}
      </div>
      {audit ? <Audit alone={Boolean(data) && !first} /> : <LogsView />}
    </div>
  );
}

/** `alone` says that the first project is deleted, so its lines about all projects can only be read here. */
function Audit({ alone }: { alone: boolean }) {
  const { t } = useI18n();
  const range = usePeriod('last30', Infinity);
  const [file, setFile] = useState<JsonExport>();
  const [all, setAll] = useState(false);
  const source = alone && all ? '/api/workspaces/history' : '/api/audit';
  return (
    <div className="space-y-4">
      {alone && <Tabs value={all ? 'all' : 'this'} onValueChange={(value) => setAll(value === 'all')}>
        <TabsList ref={slides}><TabsTrigger value="this">{t('history.thisProject')}</TabsTrigger><TabsTrigger value="all">{t('history.allProjects')}</TabsTrigger></TabsList>
      </Tabs>}
      <AuditView key={source} source={source} start={range.first} end={range.last} valid={range.valid} days={<PeriodPicker period={range} />} onData={(value) => setFile({
        fileName: `lumen-audit-${range.start}.json`, content: JSON.stringify(value, null, 2),
      })} />
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </div>
  );
}

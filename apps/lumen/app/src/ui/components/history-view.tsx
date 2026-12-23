import { useQuery } from '@tanstack/react-query';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { DateRange, useDateRange } from './date-range';
import { ExportPreview, type JsonExport } from './export-preview';
import { AuditView } from './insights-audit';
import { LogsView } from './logs-view';
import { workspacesQuery } from './project-settings';

/** What happened on this computer: Lumen's own log, and the audit of every change. */
export function HistoryView({ part, change }: { part?: string; change: (part?: string) => void }) {
  const { t } = useI18n();
  const audit = part === 'audit';
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Tabs value={audit ? 'audit' : 'logs'} onValueChange={(value) => change(value === 'audit' ? 'audit' : undefined)}>
          <TabsList><TabsTrigger value="logs">{t('logs.title')}</TabsTrigger><TabsTrigger value="audit">{t('insights.tab.audit')}</TabsTrigger></TabsList>
        </Tabs>
        <p className="text-muted-foreground text-sm">{t(audit ? 'history.auditHint' : 'history.logsHint')}</p>
        {audit && <Elsewhere />}
      </div>
      {audit ? <Audit /> : <LogsView />}
    </div>
  );
}

/** Changes to projects and preferences are kept once, with the first project. */
function Elsewhere() {
  const { t } = useI18n();
  const { workspaces = [], root, current } = useQuery(workspacesQuery).data ?? {};
  const first = workspaces.flatMap((item) => item.projects).find((item) => item.id === root);
  if (!first || root === current) return null;
  return <p className="text-muted-foreground text-sm">{t('history.auditElsewhere', { name: first.name })}</p>;
}

function Audit() {
  const { t } = useI18n();
  const range = useDateRange();
  const [file, setFile] = useState<JsonExport>();
  return (
    <div className="space-y-4">
      <DateRange range={range} />
      {range.valid ? <AuditView start={range.first} end={range.last} onData={(value) => setFile({
        fileName: `lumen-audit-${range.start}.json`, content: JSON.stringify(value, null, 2),
      })} /> : <p role="alert" className="text-destructive">{t('insights.invalidRange')}</p>}
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </div>
  );
}

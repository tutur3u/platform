import { useDates } from './date-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Copy, Database, Download, Folder, History, RefreshCw, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { counted } from '../lib/counted';
import { readArchive } from '../lib/download-archive';
import { useExport } from '../lib/use-export';
import { ExportPreview, type JsonExport } from './export-preview';
import { IconButton } from './icon-fact';
import { metaQuery, useInvalidate } from '../queries';
import { backupsQuery, settingsQuery } from '../settings-api';
import type { ImportPreview } from '../../domain/data-transfer';
import { More, Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { type Transfer, TransferPreview } from './transfer-preview';

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Where data lives, snapshots of it, and moving all of it in or out. */
export function DataSection() {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const meta = useQuery(metaQuery);
  const settings = useQuery(settingsQuery);
  const backups = useQuery(backupsQuery);
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const file = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<JsonExport>();

  const backup = useMutation({
    mutationFn: () => api<{ name: string }>('/api/backups', { method: 'POST' }),
    onSuccess: (result) => {
      toast.success(t('data.backedUp', { name: result.name }));
      void client.invalidateQueries({ queryKey: backupsQuery.queryKey });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const exportAll = useMutation({
    mutationFn: () => api<{ fileName: string; content: string }>('/api/data/export'),
    onSuccess: setPreview,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const archive = useExport('all-files');
  const [transfer, setTransfer] = useState<Transfer>();
  const readFile = useMutation({
    mutationFn: async (content: string): Promise<Transfer> => ({ content, ...await api<ImportPreview>('/api/data/import/preview', { method: 'POST', body: { content } }) }),
    onSuccess: setTransfer,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const importAll = useMutation({
    mutationFn: (body: { content: string; same: 'skip' | 'add' }) => api<{ collections: number; records: number }>('/api/data/import', { method: 'POST', body }),
    onSuccess: (result) => {
      toast.success(t('data.imported', { records: t(counted('records.count', result.records), { n: result.records }), collections: t(counted('data.collections', result.collections), { n: result.collections }) }));
      setTransfer(undefined);
      void invalidate();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const dataDir = settings.data?.dataDir ?? meta.data?.dataDir ?? '';
  const latest = backups.data?.backups[0];

  return (
    <SettingsSection id="data" title={t('settings.data')}>
      <Setting icon={History} label={t('data.backups')}
        hint={latest ? t('data.latestBackup', { when: dates.full(latest.createdAt, 'minutes'), size: size(latest.size), n: backups.data?.backups.length ?? 0 }) : backups.data && t('data.noBackups')}>
        <Button variant="outline" size="sm" disabled={backup.isPending} onClick={() => backup.mutate()}>
          <RefreshCw aria-hidden="true" className={backup.isPending ? 'motion-safe:animate-spin' : undefined} />
          {t('data.backUpNow')}
        </Button>
      </Setting>
      <Setting icon={Database} label={t('data.everything')} hint={t('data.everythingHint')}>
        <Button variant="outline" size="sm" disabled={exportAll.isPending} onClick={() => exportAll.mutate()}>
          <Download aria-hidden="true" />
          {t('records.export')}
        </Button>
        <Button variant="outline" size="sm" disabled={readFile.isPending || importAll.isPending} onClick={() => file.current?.click()}>
          <Upload aria-hidden="true" />
          {t('import.title')}
        </Button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label={t('import.choose')}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = '';
            if (chosen) void chosen.text().then((content) => readFile.mutate(content));
          }}
        />
      </Setting>
      <More>
        <Setting icon={Folder} label={t('settings.dataDir')} hint={t('data.dirHint')}>
          <code className="min-w-0 max-w-64 truncate rounded bg-muted px-2 py-1 font-mono text-xs" title={dataDir}>{dataDir}</code>
          <IconButton label={t('data.copyPath')} icon={Copy}
            onClick={() => void copyText(dataDir).then((copied) => copied ? toast.success(t('data.copiedPath')) : toast.error(t('error.clipboard')))} />
        </Setting>
        <Setting icon={Archive} label={t('data.researchExport')} hint={<span role="status">{archive.words ?? t('data.researchExportHint')}</span>}>
          <Button variant="outline" size="sm" disabled={archive.busy} onClick={() => archive.run('lumen-research.tar', () => readArchive('/api/data/research-export'))}>
            <Download aria-hidden="true" />{t('json.download')}
          </Button>
        </Setting>
      </More>
      <TransferPreview file={transfer} busy={importAll.isPending} close={() => setTransfer(undefined)} run={(content, same) => importAll.mutate({ content, same })} />
      <ExportPreview file={preview} close={() => setPreview(undefined)} />
    </SettingsSection>
  );
}

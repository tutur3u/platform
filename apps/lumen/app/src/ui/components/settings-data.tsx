import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Copy, Download, RefreshCw, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useRef, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { downloadArchive } from '../lib/download-archive';
import { ExportPreview, type JsonExport } from './export-preview';
import { metaQuery, useInvalidate } from '../queries';
import { backupsQuery, settingsQuery } from '../settings-api';
import { SettingsRow, SettingsSection } from './settings-section';

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Where data lives, snapshots of it, and moving all of it in or out. */
export function DataSection() {
  const { t, errorMessage } = useI18n();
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
  const archive = useMutation({
    mutationFn: () => downloadArchive('/api/data/research-export', 'lumen-research.tar'),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const importAll = useMutation({
    mutationFn: (content: string) => api<{ collections: number; records: number }>('/api/data/import', { method: 'POST', body: { content } }),
    onSuccess: (result) => {
      toast.success(t('data.imported', { c: result.collections, n: result.records }));
      void invalidate();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const dataDir = settings.data?.dataDir ?? meta.data?.dataDir ?? '';
  const latest = backups.data?.backups[0];

  return (
    <SettingsSection id="data" title={t('settings.data')}>
      <SettingsRow label={t('settings.dataDir')} hint={t('data.dirHint')}>
        <code className="max-w-64 truncate rounded bg-muted px-2 py-1 font-mono text-xs" title={dataDir}>
          {dataDir}
        </code>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('data.copyPath')}
          onClick={() => void copyText(dataDir).then(() => toast.success(t('data.copiedPath')), () => toast.error(t('error.clipboard')))}
        >
          <Copy />
        </Button>
      </SettingsRow>
      <SettingsRow
        label={t('data.backups')}
        hint={latest ? t('data.latestBackup', { when: new Date(latest.createdAt).toLocaleString(), size: size(latest.size), n: backups.data?.backups.length ?? 0 }) : t('data.noBackups')}
      >
        <Button variant="outline" disabled={backup.isPending} onClick={() => backup.mutate()}>
          <RefreshCw className={backup.isPending ? 'animate-spin' : undefined} />
          {t('data.backUpNow')}
        </Button>
      </SettingsRow>
      <SettingsRow label={t('data.everything')} hint={t('data.everythingHint')}>
        <Button variant="outline" disabled={exportAll.isPending} onClick={() => exportAll.mutate()}>
          <Download />
          {t('records.export')}
        </Button>
        <Button variant="outline" disabled={importAll.isPending} onClick={() => file.current?.click()}>
          <Upload />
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
            if (chosen) void chosen.text().then((content) => importAll.mutate(content));
          }}
        />
      </SettingsRow>
      <SettingsRow label={t('data.researchExport')} hint={t('data.researchExportHint')}>
        <Button variant="outline" disabled={archive.isPending} onClick={() => archive.mutate()}>
          <Archive aria-hidden="true" />{t('json.download')}
        </Button>
      </SettingsRow>
      <ExportPreview file={preview} close={() => setPreview(undefined)} />
    </SettingsSection>
  );
}

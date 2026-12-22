import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, ScanSearch } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import { RETENTION_CHOICES, type RetentionCategory, type RetentionChoice, type RetentionPreview, type RetentionRow } from '../../insights/retention-types';
import { api } from '../api';
import { downloadArchive } from '../lib/download-archive';
import { useI18n } from '../i18n';
import { ExportPreview, type JsonExport } from './export-preview';
import { filesize } from './local-job-progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { SettingsRow, SettingsSection } from './settings-section';

const KEY = ['retention'];

export function RetentionSettings() {
  const { t, language, errorMessage } = useI18n();
  const [plan, setPlan] = useState<RetentionPreview>();
  const [file, setFile] = useState<JsonExport>();
  const client = useQueryClient();
  const settings = useQuery({ queryKey: KEY, queryFn: () => api<RetentionRow[]>('/api/retention') });
  const update = (rows: RetentionRow[]) => client.setQueryData(KEY, rows);
  const getPlan = useMutation({
    mutationFn: (value: { category: RetentionCategory; keep: RetentionChoice }) => api<RetentionPreview>('/api/retention/preview', { method: 'POST', body: value }),
    onSuccess: setPlan,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const apply = useMutation({
    mutationFn: (token: string) => api<{ removed: number; settings: RetentionRow[] }>(`/api/retention/${token}/confirm`, { method: 'POST', body: { confirm: true } }),
    onSuccess: (value) => {
      update(value.settings);
      setPlan(undefined);
      toast.success(t('retention.removed', { n: value.removed }));
      void client.invalidateQueries({ queryKey: ['insights'] });
      void client.invalidateQueries({ queryKey: ['logs'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const compact = useMutation({
    mutationFn: () => api<{ pagesReclaimed: number }>('/api/retention/compact', { method: 'POST' }),
    onSuccess: (value) => {
      toast.success(t('retention.compacted', { n: value.pagesReclaimed }));
      void client.invalidateQueries({ queryKey: ['insights'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const master = useMutation({
    mutationFn: (enabled: boolean) => api<RetentionRow[]>('/api/retention/forever', { method: 'POST', body: { enabled } }),
    onSuccess: update,
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <SettingsSection title={t('retention.title')}>
      <SettingsRow label={t('retention.master')}>
        <Switch checked={settings.data?.[0]?.master === true} disabled={master.isPending || !settings.data}
          aria-label={t('retention.master')} onCheckedChange={(enabled) => master.mutate(enabled)} />
      </SettingsRow>
      {settings.data?.map((row) => (
        <SettingsRow key={row.category} label={t(`retention.${row.category}`)}
          hint={t('retention.storageProjected', { current: filesize(row.bytes, language),
            projected: filesize(row.monthlyBytes * (row.keep === 'forever' ? 12 : row.keep / 30), language) })}>
          <Select value={String(row.keep)} disabled={row.master || getPlan.isPending} onValueChange={(value) => getPlan.mutate({ category: row.category, keep: value === 'forever' ? value : Number(value) as RetentionChoice })}>
            <SelectTrigger className="w-40" aria-label={t(`retention.${row.category}`)}><SelectValue /></SelectTrigger>
            <SelectContent>{RETENTION_CHOICES.map((choice) => (
              <SelectItem key={choice} value={String(choice)}>{choice === 'forever' ? t('retention.forever') : t('retention.days', { n: choice })}</SelectItem>
            ))}</SelectContent>
          </Select>
          {row.eligible > 0 && <Button variant="ghost" size="icon" className="size-7" disabled={getPlan.isPending}
            title={t('retention.reviewExpired', { n: row.eligible })} aria-label={t('retention.reviewExpired', { n: row.eligible })}
            onClick={() => getPlan.mutate({ category: row.category, keep: row.keep })}><ScanSearch aria-hidden="true" /></Button>}
        </SettingsRow>
      ))}
      <SettingsRow label={t('retention.compact')} hint={t('retention.compactHint')}>
        <Button variant="outline" size="sm" disabled={compact.isPending} onClick={() => compact.mutate()}><Archive aria-hidden="true" />{t('retention.compactAction')}</Button>
      </SettingsRow>
      {settings.error && <p className="p-2 text-destructive" role="alert">{errorMessage(settings.error)}</p>}
      <Dialog open={Boolean(plan)} onOpenChange={(open) => !open && setPlan(undefined)}>
        <DialogContent>
          <DialogTitle>{t('retention.confirm')}</DialogTitle>
          <DialogDescription>{plan && t('retention.preview', {
            n: plan.remove, bytes: filesize(plan.bytes, language),
            category: t(`retention.${plan.category}`),
            date: plan.cutoff ? new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(plan.cutoff) : t('retention.forever'),
          })}</DialogDescription>
          {plan && <p className="text-muted-foreground text-sm">
            {t('retention.future', { amount: filesize((settings.data?.find((row) => row.category === plan.category)?.monthlyBytes ?? 0)
              * (plan.keep === 'forever' ? 12 : plan.keep / 30), language) })}
          </p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPlan(undefined)}>{t('app.cancel')}</Button>
            {plan && plan.remove > 0 && <Button variant="outline" onClick={() => {
              const base = `/api/retention/${plan.token}`;
              const download = plan.category === 'media'
                ? downloadArchive(`${base}/media`, 'lumen-retention-media.tar')
                : api(`${base}/export`).then((value) => setFile({
                  fileName: `lumen-retention-${plan.category}.json`, content: JSON.stringify(value, null, 2),
                }));
              void download.catch((error) => toast.error(errorMessage(error)));
            }}><Download />{t('retention.exportFirst')}</Button>}
            <Button variant={plan?.remove ? 'destructive' : 'default'} disabled={!plan || apply.isPending} onClick={() => plan && apply.mutate(plan.token)}>
              {t(plan?.remove ? 'retention.delete' : 'app.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </SettingsSection>
  );
}

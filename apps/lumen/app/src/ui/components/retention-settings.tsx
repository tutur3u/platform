import { useDates } from './date-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, ChartLine, Coins, Download, Eraser, File, GitCommitVertical, HardDrive, Infinity as InfinityIcon, MessagesSquare, ScanSearch, ScrollText, ShieldCheck } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useEffect, useRef, useState } from 'react';
import { RETENTION_CHOICES, type RetentionCategory, type RetentionChoice, type RetentionPreview, type RetentionRow } from '../../insights/retention-types';
import { api } from '../api';
import { readArchive } from '../lib/download-archive';
import { useExport } from '../lib/use-export';
import { useI18n } from '../i18n';
import { ExportPreview, type JsonExport } from './export-preview';
import { filesize } from './local-job-progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { UndoEnds } from './saved-plan';
import { More, Setting } from './setting-parts';
import { SettingsSection, showPart } from './settings-section';

const KEY = ['retention'];
const KINDS = {
  logs: ScrollText, usage: Coins, analytics: ChartLine, audit: ShieldCheck,
  versions: GitCommitVertical, snapshots: Camera, chat: MessagesSquare, media: File,
} satisfies Record<RetentionCategory, unknown>;

/** How long history is kept, eight kinds with their own time under one line, and freeing unused space. */
export function RetentionSettings({ open: asked }: { open: boolean }) {
  const { t, language, errorMessage } = useI18n();
  const dates = useDates();
  const [plan, setPlan] = useState<RetentionPreview>();
  const [file, setFile] = useState<JsonExport & { answer: (chosen?: Blob) => void }>();
  const copy = useExport('before-deleting');
  // Leaving the settings closes an open preview, which is no export. Otherwise the deletion would wait for an answer that never comes.
  const preview = useRef<{ here: boolean; answer?: (chosen?: Blob) => void }>({ here: false });
  useEffect(() => {
    const now = preview.current;
    now.here = true;
    return () => { now.here = false; now.answer?.(); };
  }, []);
  /** What the person has read here is not said about the next plan. An export that ends while this is closed is told when it opens again. */
  const close = () => { copy.forget(); setPlan(undefined); };
  const client = useQueryClient();
  const settings = useQuery({ queryKey: KEY, queryFn: () => api<RetentionRow[]>('/api/retention') });
  const [open, setOpen] = useState(asked);
  const settled = !settings.isPending;
  useEffect(() => { if (asked) { setOpen(true); if (settled) showPart('retention'); } }, [asked, settled]);
  const rows = settings.data ?? [];
  const old = rows.reduce((sum, row) => sum + row.eligible, 0);
  const stored = rows.reduce((sum, row) => sum + row.bytes, 0);
  const most = Math.max(1, ...rows.map((row) => row.bytes));
  const update = (rows: RetentionRow[]) => client.setQueryData(KEY, rows);
  const getPlan = useMutation({
    mutationFn: (value: { category: RetentionCategory; keep: RetentionChoice }) => api<RetentionPreview>('/api/retention/preview', { method: 'POST', body: value }),
    onSuccess: setPlan,
    onError: (error) => toast.error(errorMessage(error)),
  });
  /** The export of what a plan would delete. It lasts until the file is in its place, or the person has closed the preview. */
  const exportFirst = ({ token, category }: RetentionPreview) => {
    const base = `/api/retention/${token}`;
    if (category === 'media') return copy.run('lumen-retention-media.tar', () => readArchive(`${base}/media`));
    const fileName = `lumen-retention-${category}.json`;
    copy.run(fileName, async () => {
      const content = JSON.stringify(await api(`${base}/export`), null, 2);
      if (!preview.current.here) return undefined;
      return new Promise((resolve) => {
        const answer = (chosen?: Blob) => { preview.current.answer = undefined; setFile(undefined); resolve(chosen); };
        preview.current.answer = answer;
        setFile({ fileName, content, answer });
      });
    });
  };
  const apply = useMutation({
    mutationFn: (token: string) => api<{ removed: number; settings: RetentionRow[] }>(`/api/retention/${token}/confirm`, { method: 'POST', body: { confirm: true } }),
    onSuccess: (value) => {
      update(value.settings);
      close();
      toast.success(t('retention.removed', { n: value.removed }));
      void client.invalidateQueries({ queryKey: ['insights'] });
      void client.invalidateQueries({ queryKey: ['logs'] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const compact = useMutation({
    mutationFn: () => api<{ pagesReclaimed: number }>('/api/retention/compact', { method: 'POST' }),
    onSuccess: (value) => {
      toast.success(t(value.pagesReclaimed > 0 ? 'retention.compacted' : 'retention.compactedNone'));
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
    <SettingsSection id="retention" title={t('retention.title')} description={t('retention.hint')}>
      <Setting icon={InfinityIcon} label={t('retention.master')}>
        <Switch checked={settings.data?.[0]?.master === true} disabled={master.isPending || !settings.data}
          aria-label={t('retention.master')} onCheckedChange={(enabled) => master.mutate(enabled)} />
      </Setting>
      {rows.length > 0 && <More open={open} onOpenChange={setOpen} label={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {t('retention.times')}
        <span className="flex items-center gap-1 font-normal text-muted-foreground text-xs tabular-nums"><HardDrive aria-hidden="true" className="size-3.5" />{t('retention.stored', { size: filesize(stored, language) })}</span>
        {old > 0 && <span className="flex items-center gap-1 font-normal text-warning text-xs tabular-nums"><ScanSearch aria-hidden="true" className="size-3.5" />{t('retention.timesOld', { n: old })}</span>}
      </span>}>
        {rows.map((row) => (
        <Setting key={row.category} icon={KINDS[row.category]} label={t(`retention.${row.category}`)}
          hint={<span className="flex flex-wrap items-center gap-x-2">
            <Progress className="h-1.5 w-16" aria-hidden="true" value={100 * row.bytes / most} />
            {row.bytes + row.monthlyBytes === 0 ? t('retention.nothing') : t('retention.storageProjected', { current: filesize(row.bytes, language),
              projected: filesize(row.monthlyBytes * (row.keep === 'forever' ? 12 : row.keep / 30), language) })}
          </span>}>
          <Select value={String(row.keep)} disabled={row.master || getPlan.isPending} onValueChange={(value) => getPlan.mutate({ category: row.category, keep: value === 'forever' ? value : Number(value) as RetentionChoice })}>
            <SelectTrigger className="w-56" aria-label={t(`retention.${row.category}`)}><SelectValue /></SelectTrigger>
            <SelectContent>{RETENTION_CHOICES.map((choice) => (
              <SelectItem key={choice} value={String(choice)}>{choice === 'forever' ? t('retention.forever') : t('retention.days', { n: choice })}</SelectItem>
            ))}</SelectContent>
          </Select>
          {row.eligible > 0 && <Button variant="ghost" size="icon" className="size-8" disabled={getPlan.isPending}
            title={t('retention.reviewExpired', { n: row.eligible })} aria-label={t('retention.reviewExpired', { n: row.eligible })}
            onClick={() => getPlan.mutate({ category: row.category, keep: row.keep })}><ScanSearch aria-hidden="true" /></Button>}
        </Setting>
        ))}
      </More>}
      <Setting icon={Eraser} label={t('retention.compact')} hint={t('retention.compactHint')}>
        <Button variant="outline" size="sm" disabled={compact.isPending} onClick={() => compact.mutate()}>{t('retention.compactAction')}</Button>
      </Setting>
      {settings.error && <p className="p-4 text-destructive text-sm md:px-5" role="alert">{errorMessage(settings.error)}</p>}
      <Dialog open={Boolean(plan)} onOpenChange={(open) => !open && close()}>
        <DialogContent data-asks="">
          <DialogTitle>{t('retention.confirm')}</DialogTitle>
          <DialogDescription>{plan && t('retention.preview', {
            n: plan.remove, bytes: filesize(plan.bytes, language),
            category: t(`retention.${plan.category}`),
            date: plan.cutoff ? dates.exact(plan.cutoff) : t('retention.forever'),
          })}</DialogDescription>
          {plan?.marked && <div className="space-y-1 text-sm">
            <p className="font-medium">{t('retention.marked', { n: plan.marked.length })}</p>
            <ul className="max-h-32 list-disc overflow-y-auto pl-5 text-muted-foreground wrap-anywhere">{plan.marked.map((title, at) => <li key={at}>{title || t('chat.untitled')}</li>)}</ul>
          </div>}
          {plan && <p className="text-muted-foreground text-sm">
            {t('retention.future', { amount: filesize((settings.data?.find((row) => row.category === plan.category)?.monthlyBytes ?? 0)
              * (plan.keep === 'forever' ? 12 : plan.keep / 30), language) })}
          </p>}
          <UndoEnds count={plan?.undo} />
          <p role="status" className="text-sm empty:hidden">{copy.words}</p>
          <DialogFooter>
            <Button variant="outline" onClick={close}>{t('app.cancel')}</Button>
            {plan && plan.remove > 0 && <Button variant="outline" disabled={copy.busy} onClick={() => exportFirst(plan)}><Download />{t('retention.exportFirst')}</Button>}
            <Button variant={plan?.remove ? 'destructive' : 'default'} disabled={!plan || apply.isPending || copy.busy} onClick={() => plan && apply.mutate(plan.token)}>
              {t(plan?.remove ? 'retention.delete' : 'app.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ExportPreview file={file} close={() => file?.answer()} save={({ content }) => file?.answer(new Blob([content]))} />
    </SettingsSection>
  );
}

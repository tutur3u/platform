import { useMutation } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { DatasetSnapshot } from '../../data/history-types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ExportPreview, type JsonExport } from './export-preview';

export function DatasetSnapshotDialog({ open, collection, close }: { open: boolean; collection: string; close: () => void }) {
  const { t, errorMessage } = useI18n();
  const [date, setDate] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  const [file, setFile] = useState<JsonExport>();
  const snapshot = useMutation({
    mutationFn: () => api<DatasetSnapshot>(`/api/collections/${collection}/snapshot`, { method: 'POST', body: { at: Date.parse(date) } }),
    onSuccess: (value) => {
      setFile({ fileName: `lumen-snapshot-${new Date(value.at).toISOString().slice(0, 10)}.json`, content: JSON.stringify(value, null, 2) });
      close();
    },
  });
  return <>
    <Dialog open={open} onOpenChange={(value) => !value && close()}>
      <DialogContent>
        <DialogTitle>{t('data.snapshot')}</DialogTitle>
        <DialogDescription>{t('data.snapshotHint')}</DialogDescription>
        <Input type="datetime-local" aria-label={t('data.asOf')} value={date} onChange={(event) => setDate(event.target.value)} />
        {snapshot.error && <p role="alert" className="text-destructive text-sm">{errorMessage(snapshot.error)}</p>}
        <DialogFooter><Button onClick={() => snapshot.mutate()} disabled={!Number.isFinite(Date.parse(date)) || snapshot.isPending}>{t('data.saveSnapshot')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <ExportPreview file={file} close={() => setFile(undefined)} />
  </>;
}

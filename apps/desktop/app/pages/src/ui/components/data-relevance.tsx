import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import type { RelevanceChange } from '../../insights/types';
import { api } from '../api';
import { collectionsQuery } from '../queries';
import { useI18n } from '../i18n';
import { RelevanceChanges } from './insights-storage';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const WINDOWS = ['7', '30', '90', '365'];

export function DataRelevance({ open, collection, close }: { open: boolean; collection?: string; close: () => void }) {
  const { t, collectionName, errorMessage } = useI18n();
  const selected = useQuery(collectionsQuery).data?.find((item) => item.id === collection);
  const [days, setDays] = useState('30');
  const result = useQuery({
    queryKey: ['insights', 'relevance', collection, days], enabled: open,
    queryFn: () => api<RelevanceChange[]>(`/api/insights/relevance?${new URLSearchParams({
      days, ...(collection ? { collection } : {}),
    })}`),
  });
  return (
    <Dialog open={open} onOpenChange={(show) => !show && close()}>
      <DialogContent className="flex max-h-[88dvh] flex-col sm:max-w-4xl">
        <DialogTitle>{t('data.relevanceHistory')}</DialogTitle>
        <DialogDescription>{selected ? collectionName(selected) : t('data.all')}</DialogDescription>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-40" aria-label={t('insights.period')}><SelectValue /></SelectTrigger>
          <SelectContent>{WINDOWS.map((value) => <SelectItem key={value} value={value}>{t('retention.days', { n: value })}</SelectItem>)}</SelectContent>
        </Select>
        <div className="min-h-0 overflow-auto">
          {result.isPending && <Loading />}
          {result.error && <p role="alert" className="text-destructive">{errorMessage(result.error)}</p>}
          {result.data && <RelevanceChanges rows={result.data} onOpenRecord={close} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

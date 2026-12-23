import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Compass, FileX } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect } from 'react';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import type { StoredRecord } from '../types';
import { EmptyState } from './empty-state';
import { Page } from './page';
import { FrameButtons, FrameTitle, RecordFrame } from './record-frame';

/** An address that leads to no page. */
export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <Page>
      <EmptyState page icon={Compass} title={t('missing.page')} hint={t('missing.pageHint')}>
        <Button asChild><Link to="/home">{t('missing.home')}</Link></Button>
        <Button asChild variant="outline"><Link to="/explorer">{t('ex.allRecords')}</Link></Button>
      </EmptyState>
    </Page>
  );
}

/**
 * Says so when the address names a record that is gone, where the record would have opened. `id` is empty while the
 * page has the record itself. In one dataset, a record of another one opens there.
 */
export function MissingRecord({ id, collectionId, onClose }: { id?: string; collectionId?: string; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data, error } = useQuery({ queryKey: ['record', id], enabled: Boolean(id), queryFn: () => api<StoredRecord>(`/api/records/${encodeURIComponent(id!)}`) });
  const elsewhere = id && collectionId && data && data.collectionId !== collectionId ? data.collectionId : undefined;
  useEffect(() => {
    if (elsewhere) void navigate({ to: '/c/$collectionId', params: { collectionId: elsewhere }, search: { record: id }, replace: true });
  }, [elsewhere, id, navigate]);
  if (!id || !(error instanceof ApiError) || error.code !== 'not_found') return null;
  return (
    <RecordFrame onClose={onClose}>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b px-5 py-4"><FrameTitle>{t('missing.record')}</FrameTitle><div className="flex items-center gap-1"><FrameButtons /></div></header>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <FileX aria-hidden="true" className="size-8 text-muted-foreground" />
        <p className="max-w-md text-muted-foreground text-sm">{t('missing.recordHint')}</p>
        <Button onClick={onClose}>{t('missing.back')}</Button>
      </div>
    </RecordFrame>
  );
}

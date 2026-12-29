import { useQueries } from '@tanstack/react-query';
import {
  type ParentPortalInvoicePreview,
  type ParentPortalLesson,
  type ParentPortalPreviewItem,
  type ParentPortalReportRecords,
  previewParentPortalDaily,
  previewParentPortalInvoice,
  previewParentPortalReportRecords,
} from './api';

export type PreviewState<T> =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'ready'; preview: T };

export type ReportState = PreviewState<ParentPortalReportRecords>;
export type InvoiceState = PreviewState<ParentPortalInvoicePreview>;
export type DailyState = PreviewState<ParentPortalLesson>;

/**
 * What the family reads when they open each given report or invoice, keyed by
 * its ID. It loads on demand because one page can list a hundred items.
 */
function useItemPreviews<T>(
  wsId: string,
  verificationId: string,
  items: ParentPortalPreviewItem[],
  load: (wsId: string, verificationId: string, id: string) => Promise<T>
) {
  const queries = useQueries({
    queries: items.map((item) => ({
      // Under the 'preview' key, so every refresh of the list drops it too.
      queryKey: [
        'parent-portal',
        wsId,
        'preview',
        verificationId,
        'item',
        item.kind,
        item.source_id,
        item.digest,
        item.release_state,
      ],
      queryFn: () => load(wsId, verificationId, item.source_id),
      retry: false,
    })),
  });
  return new Map<string, PreviewState<T>>(
    items.map((item, index) => {
      const query = queries[index];
      if (query?.data) {
        return [item.source_id, { status: 'ready', preview: query.data as T }];
      }
      if (query?.isError && !query.isFetching) {
        return [
          item.source_id,
          { status: 'error', retry: () => void query.refetch() },
        ];
      }
      return [item.source_id, { status: 'loading' }];
    })
  );
}

const ofKind = (
  items: ParentPortalPreviewItem[],
  kind: ParentPortalPreviewItem['kind']
) =>
  items.filter(
    (item) => item.kind === kind && item.release_state !== 'unavailable'
  );

export const useReportPreviews = (
  wsId: string,
  verificationId: string,
  items: ParentPortalPreviewItem[]
) =>
  useItemPreviews(
    wsId,
    verificationId,
    ofKind(items, 'report'),
    previewParentPortalReportRecords
  );

export const useInvoicePreviews = (
  wsId: string,
  verificationId: string,
  items: ParentPortalPreviewItem[]
) =>
  useItemPreviews(
    wsId,
    verificationId,
    ofKind(items, 'invoice'),
    previewParentPortalInvoice
  );

export const useDailyPreviews = (
  wsId: string,
  verificationId: string,
  items: ParentPortalPreviewItem[]
) =>
  useItemPreviews(
    wsId,
    verificationId,
    ofKind(items, 'daily'),
    previewParentPortalDaily
  );

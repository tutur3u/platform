import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Link2, Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useI18n } from '../i18n';
import { relatedQuery } from '../queries';
import type { LinkedRecord, StoredRecord } from '../types';
import { useLinkRecords } from './relationship-editor';

/**
 * Records related to this one that it does not already link to. With embeddings on they are
 * close in meaning; otherwise they share words or tags. Linked records are listed by RecordLinks.
 * Each suggestion can be accepted as a direct link, which RecordLinks then lists.
 */
export function RelatedRecords({ record, onOpen }: { record: StoredRecord; onOpen?: (target: LinkedRecord) => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const link = useLinkRecords();
  const related = useQuery(relatedQuery(record.id));
  const items = (related.data?.related ?? []).filter((item) => item.via !== 'link');
  if (related.isPending) {
    return (
      <div className="space-y-1.5" aria-hidden="true">
        <Skeleton className="h-3.5 w-24" />
        <div className="flex gap-1.5">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-28" />
        </div>
      </div>
    );
  }
  if (!items.length) return null;
  const byMeaning = related.data?.embeddings === 'ready' || related.data?.embeddings === 'stale';
  return (
    <section aria-label={t('related.title')} className="space-y-1.5">
      <h3 className="flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
        <Sparkles className="size-3.5" aria-hidden="true" />
        {byMeaning ? t('related.byMeaning') : t('related.byWords')}
      </h3>
      <div className="flex flex-wrap gap-1.5">
        {items.map(({ record: target, via }) => (
          <span key={target.id} className="inline-flex items-center">
            <Badge variant="outline" className="rounded-r-none" asChild>
              <button
                type="button"
                title={via === 'embedding' ? t('related.viaEmbedding') : t('related.viaText')}
                onClick={() => onOpen ? onOpen(target) :
                  void navigate({ to: '/c/$collectionId', params: { collectionId: target.collectionId }, search: { record: target.id } })
                }
              >
                {target.title || t('records.untitled')}
              </button>
            </Badge>
            <Badge variant="outline" className="-ml-px rounded-l-none px-1" asChild>
              <button
                type="button"
                aria-label={t('relationships.accept', { name: target.title || t('records.untitled') })}
                title={t('relationships.accept', { name: target.title || t('records.untitled') })}
                onClick={() => void link(record.id, target, '', 'suggestion')}
              >
                <Link2 className="size-3" aria-hidden="true" />
              </button>
            </Badge>
          </span>
        ))}
      </div>
    </section>
  );
}

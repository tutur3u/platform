import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, Plus } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { toast } from '@tuturuuu/ui/sonner';
import { api } from '../api';
import { useI18n } from '../i18n';
import { linksQuery, useInvalidate } from '../queries';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { RelationshipEditor } from './relationship-editor';

/**
 * Outgoing links and backlinks of a record; an unresolved [[link]] can create its record.
 * Direct links, made without a relation field, are added, labelled and removed here too.
 */
export function RecordLinks({ record, collection, onOpen }: {
  record: StoredRecord; collection: Collection;
  /** Opens a linked record in place. Without it the record opens in Data. */
  onOpen?: (target: LinkedRecord) => void;
}) {
  const { t, fieldLabel, errorMessage } = useI18n();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const links = useQuery(linksQuery(record.id));
  const outgoing = links.data?.outgoing ?? [];
  const incoming = links.data?.incoming ?? [];

  const open = (target: LinkedRecord) => onOpen ? onOpen(target) :
    void navigate({ to: '/c/$collectionId', params: { collectionId: target.collectionId }, search: { record: target.id } });
  const label = (key: string) => {
    const field = collection.fields.find((item) => item.key === key);
    return field ? fieldLabel(collection, field) : key;
  };
  const create = async (title: string) => {
    const titleField = collection.fields[0];
    if (!titleField) return;
    try {
      const created = await api<StoredRecord>(`/api/collections/${collection.id}/records`, {
        method: 'POST',
        body: { data: { [titleField.key]: title } },
      });
      await invalidate();
      toast.success(t('links.created', { name: title }), {
        action: { label: t('links.open'), onClick: () => open({ id: created.id, collectionId: collection.id, title }) },
      });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <section aria-label={t('links.title')} className={onOpen ? 'space-y-3' : 'space-y-3 border-t pt-4'}>
      <RelationshipEditor record={record} onOpen={onOpen} alone={Boolean(links.data) && !outgoing.length && !incoming.length} />
      {outgoing.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="flex items-center gap-1.5 text-muted-foreground text-xs font-medium">
            <ArrowRight className="size-3.5" aria-hidden="true" />
            {t('links.outgoing', { n: outgoing.length })}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {outgoing.map((link) =>
              link.record ? (
                <Badge key={`${link.field}:${link.label}`} variant="secondary" className="max-w-full whitespace-normal text-left [overflow-wrap:anywhere]" asChild>
                  <button type="button" title={label(link.field)} onClick={() => link.record && open(link.record)}>
                    {link.record.title || t('records.untitled')}
                  </button>
                </Badge>
              ) : (
                <Badge key={`${link.field}:${link.label}`} variant="outline" className="max-w-full whitespace-normal text-left [overflow-wrap:anywhere]" asChild>
                  <button type="button" className="gap-1 border-dashed" onClick={() => void create(link.label)}>
                    <Plus className="size-3" aria-hidden="true" />
                    {t('links.createNamed', { name: link.label })}
                  </button>
                </Badge>
              )
            )}
          </div>
        </div>
      )}
      {incoming.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="flex items-center gap-1.5 text-muted-foreground text-xs font-medium">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            {t('links.backlinks', { n: incoming.length })}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {incoming.map((link) => (
              <Badge key={`${link.record.id}:${link.field}`} variant="secondary" className="max-w-full whitespace-normal text-left [overflow-wrap:anywhere]" asChild>
                <button type="button" onClick={() => open(link.record)}>
                  {link.record.title || t('records.untitled')}
                </button>
              </Badge>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

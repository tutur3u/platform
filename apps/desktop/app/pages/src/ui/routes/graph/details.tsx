import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useEffect, useId } from 'react';
import { CollectionMark } from '../../components/collection-mark';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { plainValue } from '../../lib/records';
import type {
  Collection,
  Field,
  LinkedRecord,
  RecordLinks,
  StoredRecord,
} from '../../types';
import { recordQuery, wholeKey } from './calls';
import { recordAtQuery } from './past';
import { isGone, useWords, wordFor } from './words';

/** A link that somebody made between two records, without a field for it. */
export interface DirectLink {
  key: string;
  label: string;
  record: LinkedRecord;
}

interface Row {
  key: string;
  label: string;
  /** Null for a record that is gone. */
  record: LinkedRecord | null;
}

const NO_LINKS: RecordLinks = { outgoing: [], incoming: [] };

/** One record as plain text, with what it links to. Nothing can be changed here, and no address in it can be opened. */
export function Details({
  node,
  collections,
  order,
  direct,
  at,
  onOpen,
  onClose,
}: {
  node: LinkedRecord;
  collections: Collection[];
  order: string[];
  /** Links without a field of the record. In the past: all of them. */
  direct: DirectLink[];
  /** The moment that the record is shown from. Without one it is now. */
  at?: number;
  onOpen: (record: LinkedRecord) => void;
  onClose: () => void;
}) {
  const { t, collectionName, language } = useI18n();
  const word = useWords();
  const id = useId();
  const now = useQuery({ ...recordQuery(node.id), enabled: at === undefined });
  const past = useQuery({
    ...recordAtQuery(node.id, at ?? 0),
    enabled: at !== undefined,
  });
  const found = at === undefined ? now : past;
  const client = useQueryClient();
  const isOver = isGone(found.error);
  useEffect(() => {
    // The map hears of it too, and goes away with everything else.
    if (isOver) void client.invalidateQueries({ queryKey: wholeKey });
  }, [client, isOver]);
  const known = collections.find(({ id }) => id === node.collectionId);
  // A record of the past has the fields that its dataset had then.
  const collection =
    at === undefined || !past.data
      ? known
      : { createdAt: 0, updatedAt: 0, count: 0, ...past.data.collection };
  return (
    <aside
      aria-labelledby={id}
      data-graph-details=""
      className="flex max-h-[60dvh] w-full shrink-0 flex-col overflow-hidden rounded-lg border bg-card md:max-h-none md:w-80"
    >
      <header className="flex items-start gap-2 border-b p-3">
        <CollectionMark
          order={order}
          id={node.collectionId}
          className="mt-1 size-4"
        />
        <div className="min-w-0 flex-1">
          <h2 id={id} className="break-words font-semibold">
            {node.title || t('records.untitled')}
          </h2>
          {collection && (
            <p className="truncate text-muted-foreground text-xs">
              {collectionName(collection)}
            </p>
          )}
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-label={word('close')}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3 text-sm">
        {at !== undefined && past.data && !isOver ? (
          <>
            <Fields record={past.data} collection={collection} />
            <Section title={word('links')}>
              <Links
                links={NO_LINKS}
                direct={direct}
                collection={collection}
                collections={collections}
                order={order}
                onOpen={onOpen}
              />
            </Section>
          </>
        ) : at === undefined && now.data && !isOver ? (
          <>
            <Fields record={now.data.record} collection={collection} />
            <Section title={word('links')}>
              <Links
                links={now.data.links}
                direct={direct}
                collection={collection}
                collections={collections}
                order={order}
                onOpen={onOpen}
              />
            </Section>
            <p className="text-muted-foreground text-xs">
              {word('edited').replace('{date}', () =>
                showDate(now.data.record.updatedAt, language)
              )}
            </p>
          </>
        ) : found.isError ? (
          <div role="alert" className="space-y-2">
            <p>{word(wordFor(found.error))}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void found.refetch()}
            >
              {word('again')}
            </Button>
          </div>
        ) : (
          <p role="status" className="text-muted-foreground">
            {word('loading')}
          </p>
        )}
      </div>
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 font-medium text-muted-foreground text-xs">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** What the fields hold. The first one is the title, and a relation holds only ids, which stand under the links by name. */
export function shownFields(
  collection: Collection | undefined,
  record: Pick<StoredRecord, 'data'>
): Field[] {
  return (collection?.fields.slice(1) ?? []).filter((field) => {
    const value = record.data[field.key];
    if (field.type === 'relation') return false;
    return value !== undefined && value !== null && value !== '';
  });
}

function Fields({
  record,
  collection,
}: {
  record: Pick<StoredRecord, 'data'>;
  collection: Collection | undefined;
}) {
  const { t, fieldLabel, optionLabel, language } = useI18n();
  const word = useWords();
  const fields = shownFields(collection, record);
  if (!collection || !fields.length) return null;
  const textOf = (field: Field) => {
    const value = record.data[field.key];
    const text = plainValue(field, value, [t('app.yes'), t('app.no')]);
    if (field.type === 'date') return showDate(text, language);
    return field.type === 'choice' ? optionLabel(collection, text) : text;
  };
  return (
    <Section title={word('text')}>
      <dl className="space-y-2">
        {fields.map((field) => (
          <div key={field.key}>
            <dt className="text-muted-foreground text-xs">
              {fieldLabel(collection, field)}
            </dt>
            <dd className="whitespace-pre-wrap break-words">{textOf(field)}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Links({
  links,
  direct,
  collection,
  collections,
  order,
  onOpen,
}: {
  links: RecordLinks;
  direct: DirectLink[];
  collection: Collection | undefined;
  collections: Collection[];
  order: string[];
  onOpen: (record: LinkedRecord) => void;
}) {
  const { t, fieldLabel } = useI18n();
  const word = useWords();
  const labelIn = (owner: Collection | undefined, key: string) => {
    const field = owner?.fields.find((one) => one.key === key);
    return owner && field && field.type !== 'longtext'
      ? fieldLabel(owner, field)
      : word('mentions');
  };
  const rows: Row[] = [
    ...links.outgoing.map(({ field, record }, index) => ({
      key: `out ${index}`,
      label: labelIn(collection, field),
      record,
    })),
    ...links.incoming.map(({ field, record }, index) => ({
      key: `in ${index}`,
      label: `← ${labelIn(
        collections.find(({ id }) => id === record.collectionId),
        field
      )}`,
      record,
    })),
    ...direct.map(({ key, label, record }) => ({
      key: `direct ${key}`,
      label: label || t('graph.directEdgeUnlabelled'),
      record,
    })),
  ];
  if (!rows.length)
    return <p className="text-muted-foreground">{word('noLinks')}</p>;
  return (
    <ul className="-mx-2">
      {rows.map(({ key, label, record }) => (
        <li key={key}>
          {record ? (
            <button
              type="button"
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
              onClick={() => onOpen(record)}
            >
              <CollectionMark
                order={order}
                id={record.collectionId}
                className="mt-0.5 size-3.5"
              />
              <span className="min-w-0 flex-1">
                <span className="block break-words">
                  {record.title || t('records.untitled')}
                </span>
                <span className="block text-muted-foreground text-xs">
                  {label}
                </span>
              </span>
            </button>
          ) : (
            <p className="px-2 py-1.5 text-muted-foreground">
              {word('missing')}
              <span className="block text-xs">{label}</span>
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

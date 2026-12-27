import { useQuery } from '@tanstack/react-query';
import { ASKED, type ChangeItem, type ChangeOp } from '../../chat-changes/types';
import { relationIds } from '../../domain/fields';
import { useI18n } from '../i18n';
import { isEmpty } from '../lib/record-values';
import { collectionsQuery } from '../queries';
import type { Collection, Field, RecordValue } from '../types';
import { useValueText } from './field-value';

export interface ChangeLine { key: string; name?: string; label?: string; before?: string; after: string; small?: string }
export type ChangeWords = ReturnType<typeof useChangeWords>;

/** The parts of a change as they are read on its card. */
export function useChangeWords() {
  const { t, fieldLabel, collectionName } = useI18n();
  const valueText = useValueText();
  const collections = useQuery(collectionsQuery).data;
  const titled = (item: ChangeItem, id: string) => item.records[id]?.title || t('records.untitled');
  const named = (item: ChangeItem, id: string) => {
    if (id !== ASKED) return titled(item, id);
    const created = item.ops.find((op) => op.op === 'create');
    return created ? titleOf(created, item) || t('chatChange.thisRecord') : item.ask?.name ?? t('chatChange.thisRecord');
  };
  const collection = (id: string | undefined) => collections?.find((entry) => entry.id === id);
  const field = (item: ChangeItem, dataset: string | undefined, key: string): Field | undefined => item.fields[dataset ?? '']?.find((entry) => entry.key === key);
  const value = (item: ChangeItem, dataset: Collection | undefined, entry: Field | undefined, content: RecordValue) => {
    if (isEmpty(content)) return '';
    if (!entry) return String(content);
    return entry.type === 'relation' ? relationIds(content).map((id) => titled(item, id)).join(', ') : valueText(dataset, entry, content);
  };
  /** Where somebody works is a field and a connection. The line of the field says both. */
  const workplace = (item: ChangeItem, id: string) => item.ops.flatMap((op) => op.op === 'link' && op.sourceId === id ? [t('chatChange.withConnection', { name: titled(item, op.targetId), label: op.label })] : []);
  const lines = (item: ChangeItem) => item.ops.flatMap((op): ChangeLine[] => {
    const saved = item.status === 'accepted';
    if (op.op === 'set') {
      const record = item.records[op.recordId === ASKED ? item.ask?.options[0] ?? '' : op.recordId];
      const dataset = collection(record?.collectionId);
      return op.fields.map((change, index) => {
        const entry = field(item, record?.collectionId, change.key);
        const label = entry && dataset ? fieldLabel(dataset, entry) : entry?.label ?? change.key;
        // Before a person saves it, the card also says which dataset the record is in.
        return { key: `set-${change.key}`, name: named(item, op.recordId), label: !saved && index === 0 && dataset ? `${collectionName(dataset)} · ${label}` : label,
          before: value(item, dataset, entry, change.before), after: item.days?.said ?? (value(item, dataset, entry, change.after) || t('chatChange.empty')),
          ...(change.key === 'organisation' && { small: workplace(item, op.recordId).join(' · ') }) };
      });
    }
    if (op.op === 'link') {
      if (item.ops.some((other) => (other.op === 'set' && other.recordId === op.sourceId && other.fields.some(({ key }) => key === 'organisation')) || (other.op === 'create' && op.sourceId === ASKED && other.data.organisation))) return [];
      return [{ key: 'link', after: t(saved ? 'chatChange.connected' : 'chatChange.connect', { a: named(item, op.sourceId), b: named(item, op.targetId) }), small: op.label }];
    }
    const dataset = collection(op.collectionId);
    const [title, ...rest] = item.fields[op.collectionId] ?? [];
    return [{ key: 'create', after: t(saved ? 'chatChange.added' : 'chatChange.add', { dataset: dataset ? collectionName(dataset) : '', title: String(op.data[title?.key ?? ''] ?? '') }),
      // Everything that Save writes stands here, a yes or no too.
      small: [...rest.flatMap((entry) => isEmpty(op.data[entry.key]) ? [] : [`${dataset ? fieldLabel(dataset, entry) : entry.label}: ${value(item, dataset, entry, op.data[entry.key]!)}`]),
        ...(op.data.organisation ? workplace(item, ASKED) : [])].join(' · ') }];
  });
  return {
    lines, named,
    dataset: (id: string | undefined) => { const found = collection(id); return found ? collectionName(found) : ''; },
    /** The days a person can pick, written out. An event has its end too. */
    days: (item: ChangeItem) => {
      const [op] = item.ops;
      const record = op?.op === 'set' ? item.records[op.recordId] : null;
      const [dataset, shown] = [collection(record?.collectionId), (key: string, content: RecordValue) => value(item, collection(record?.collectionId), field(item, record?.collectionId, key), content)];
      return (item.days?.options ?? []).map((fields) => ({ id: String(fields[0]!.after), text: shown(fields[0]!.key, fields[0]!.after),
        more: fields.slice(1).map(({ key, after }) => { const entry = field(item, record?.collectionId, key); return `${entry && dataset ? fieldLabel(dataset, entry) : key}: ${shown(key, after)}`; }).join(' · ') }));
    },
    /** What a pick replaces, for each field that has a value now. */
    replaced: (item: ChangeItem, option: string) => {
      const record = item.records[option];
      const dataset = collection(record?.collectionId);
      return Object.entries(item.ask?.before?.[option] ?? {}).flatMap(([key, content]) => value(item, dataset, field(item, record?.collectionId, key), content) || []).join(', ');
    },
    all: (item: ChangeItem) => {
      const said = lines(item).map(({ name, label, after, small }) => [name && `${name},`, label && `${label}:`, after, small].filter(Boolean).join(' ')).join('; ');
      const [first] = item.ops;
      return said || (first?.op === 'set' ? named(item, first.recordId) : '');
    },
  };
}
const titleOf = (op: Extract<ChangeOp, { op: 'create' }>, item: ChangeItem) => String(op.data[item.fields[op.collectionId]?.[0]?.key ?? ''] ?? '');

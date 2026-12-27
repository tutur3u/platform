import { BIRTHDAY } from './birthday';
import { REPEAT } from './repeat';
import type { Field } from './fields';

export const COLLECTION_KINDS = ['notes', 'tasks', 'contacts', 'dataset'] as const;
export type CollectionKind = (typeof COLLECTION_KINDS)[number];

/**
 * Collections every install starts with. Their ids are fixed so two computers
 * that sync end up with one Notes collection, not two.
 */
export const DEFAULT_COLLECTIONS: {
  id: string;
  kind: CollectionKind;
  name: string;
  fields: Field[];
}[] = [
  {
    id: 'default-notes',
    kind: 'notes',
    name: 'Notes',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'body', label: 'Body', type: 'longtext' },
      { key: 'tags', label: 'Tags', type: 'text' },
    ],
  },
  {
    id: 'default-tasks',
    kind: 'tasks',
    name: 'Tasks',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'details', label: 'Details', type: 'longtext' },
      { key: 'priority', label: 'Priority', type: 'choice', options: ['low', 'medium', 'high'] },
      { key: 'due_date', label: 'Due date', type: 'date' },
      { key: 'done', label: 'Done', type: 'boolean' },
      { key: 'status', label: 'Status', type: 'choice', options: ['todo', 'in_progress', 'done'] },
      REPEAT,
    ],
  },
  {
    id: 'default-contacts',
    kind: 'contacts',
    name: 'Contacts',
    fields: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'phone', label: 'Phone', type: 'text' },
      { key: 'organisation', label: 'Organisation', type: 'text' },
      { key: 'note', label: 'Note', type: 'longtext' },
      BIRTHDAY,
    ],
  },
  {
    id: 'default-events',
    kind: 'dataset',
    name: 'Events',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'start_date', label: 'Start date', type: 'date' },
      { key: 'end_date', label: 'End date', type: 'date' },
      { key: 'start_time', label: 'Start time', type: 'text' },
      { key: 'end_time', label: 'End time', type: 'text' },
      { key: 'details', label: 'Details', type: 'longtext' },
      { key: 'tasks', label: 'Tasks', type: 'relation', target: 'default-tasks' },
      REPEAT,
    ],
  },
  {
    id: 'default-transactions',
    kind: 'dataset',
    name: 'Transactions',
    fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'kind', label: 'Kind', type: 'choice', options: ['income', 'expense', 'transfer'] },
      { key: 'amount_minor', label: 'Amount (minor units)', type: 'number' },
      { key: 'currency', label: 'Currency', type: 'text' },
      { key: 'category', label: 'Category', type: 'text' },
      { key: 'account', label: 'Account', type: 'text' },
      { key: 'to_account', label: 'To account', type: 'text' },
      { key: 'details', label: 'Details', type: 'longtext' },
    ],
  },
];

export const isDefaultCollection = (id: string) => DEFAULT_COLLECTIONS.some(item => item.id === id);
/** Built-in datasets keep their fields and cannot be deleted. */
export const isBuiltIn = ({ id, kind }: { id: string; kind: CollectionKind }) => kind !== 'dataset' || isDefaultCollection(id);

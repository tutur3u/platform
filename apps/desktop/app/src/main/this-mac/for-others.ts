import { basename } from 'node:path';
import { calendarText, tableText } from './export.ts';
import { type Incoming, readExport } from './import.ts';
import type { MessageText } from './message-text.ts';
import type { Store } from './store.ts';
import { hasSubtasks, parentOf } from './subtasks.ts';
import { contactsText, readContacts } from './vcard.ts';

export type ForOthers = 'ics' | 'csv' | 'vcf';

/** What other programs can read of the place, without the trash. */
export function textForOthers(store: Store, kind: ForOthers): string {
  if (kind === 'ics') return calendarText(store.all('event'));
  if (kind === 'vcf') return contactsText(store.all('contact'));
  const names = new Map(store.lists().map(({ id, name }) => [id, name]));
  return tableText(
    store.all('task').map((task) => ({
      ...task,
      listName: names.get(task.list) ?? '',
      ...(hasSubtasks(store) && {
        parentName: parentOf(store, task.id).parentName ?? '',
      }),
    }))
  );
}

/** A file that a person chose: contacts from any program, or our own copy. */
export const readChosen = (path: string): Incoming =>
  /\.vcf$/i.test(path) ? readContacts(path, new Date()) : readExport(path);

export function exportedAs(
  t: MessageText,
  kind: 'jsonl' | ForOthers,
  path: string
): string {
  const name = basename(path);
  if (kind === 'jsonl') return t.exportedText(name);
  return kind === 'vcf' ? t.exportedContacts(name) : t.exportedOther(name);
}

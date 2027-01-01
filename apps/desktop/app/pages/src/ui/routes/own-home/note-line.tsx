import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import { shortDate } from '../../../../../src/page/dates';
import { type Text, textFor } from '../../../../../src/page/text';
import type { Note } from '../../../../../src/shared/home-note';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { useAgain } from './home-api';
import { Marked } from './section';

type Imported = Extract<Note, { is: 'imported' }>;
/** It names only what is not zero. */
export function importedText(note: Imported, t: Text): string {
  const { added, copied, broughtBack, trash } = note;
  const parts = [
    added > 0 && t.importedNew(added),
    copied > 0 && t.importedCopies(copied),
    broughtBack > 0 && t.importedBack(broughtBack),
  ].filter(Boolean);
  const all = `${t.imported(added + copied + broughtBack)} ${parts.join(', ')}.`;
  return trash > 0 ? `${all} ${t.importedTrash(trash)}` : all;
}

const isReminder = ({ is }: Note) => is === 'never' || is === 'old';

export function noteText(
  note: Note,
  t: Text,
  language: 'en' | 'vi',
  now: Date
): string {
  switch (note.is) {
    case 'first':
      return t.noteFirst;
    case 'here':
      return t.noteHere;
    case 'stays':
      return t.noteStays;
    case 'never':
      return `${t.noteNever} ${t.noteExport}`;
    case 'old':
      return `${t.noteOld(note.days)} ${t.noteExport}`;
    case 'older':
      return t.noteOlder(shortDate(new Date(note.changed), language, now));
    case 'nearly-full':
      return t.noteFull;
    case 'copy-failed':
      return t.noteCopyFailed;
    case 'imported':
      return importedText(note, t);
  }
}

/** The one line below the greeting: what to know about this Mac. */
export function NoteLine({
  note,
  session,
  now,
}: {
  note: Note;
  session: string;
  now: Date;
}): ReactNode {
  const { language } = useI18n();
  const again = useAgain();
  const t = textFor(language);
  const tell = async (what: 'close' | 'sign-in') => {
    await call('home.note', { session, what });
    if (what === 'close') await again();
  };
  return (
    <div
      data-note={note.is}
      className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm"
    >
      <p
        className="min-w-48 flex-1 text-pretty"
        role={note.is === 'imported' ? 'status' : undefined}
      >
        <Marked text={noteText(note, t, language, now)} />
      </p>
      {note.is === 'first' && (
        <Button size="sm" onClick={() => void tell('sign-in')}>
          {t.signIn}
        </Button>
      )}
      {isReminder(note) ? (
        <Button size="sm" variant="ghost" onClick={() => void tell('close')}>
          {t.stopReminding}
        </Button>
      ) : (
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t.close}
          title={t.close}
          onClick={() => void tell('close')}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

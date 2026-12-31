import React, { useState, useSyncExternalStore } from 'react';
import type { RequestFailure } from '../../data/workspace-requests';
import { NoteEditorScreen } from '../../features/notes/NoteEditorScreen';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  NoteClash,
  NoteDraft,
  NoteFormController,
  NoteFormOutcome,
} from '../../state/note-form-controller';
import { plainBodyOf } from '../../state/notes-read';
import { Dialog } from '../../ui';
import { noteChangeProblem } from './noteMessages';

export interface NoteFormPageProps {
  readonly form: NoteFormController;
  readonly locale: Locale;
  readonly onClose: () => void;
}

/** Writes a note, or changes one. What was typed stays until it is saved. */
export function NoteFormPage({ form, locale, onClose }: NoteFormPageProps) {
  const m = getMessages(locale);
  const { note, unsaved } = form;
  const { clash } = useSyncExternalStore(form.subscribe, form.getSnapshot);
  const [initial] = useState(() => {
    const { title, body } = unsaved ?? {
      title: note?.title ?? '',
      body: note ? plainBodyOf(note) : '',
    };
    return { id: note?.id, title, body };
  });
  const [problem, setProblem] = useState<string | null>(
    unsaved ? m.noteUnsaved : null
  );
  const [copying, setCopying] = useState(false);
  const formatted = initial.body === null;

  const draftOf = ({ title, body }: NoteDraft): NoteDraft => ({
    title,
    body: formatted ? null : body,
  });
  const finish = async (saving: Promise<NoteFormOutcome>) => {
    setProblem(null);
    const outcome = await saving;
    if (outcome === 'saved') onClose();
    else setProblem(problemText(outcome, form.getSnapshot().clash, locale));
  };
  const saveAsNew = async () => {
    setCopying(true);
    await finish(form.saveAsNew());
    setCopying(false);
  };

  // Text with formatting is not in the form, so it cannot be a new note.
  const question =
    clash && clash.kind !== 'title' && !formatted
      ? {
          changed: m.noteClashChanged,
          locked: m.noteClashLocked,
          deleted: m.noteClashDeleted,
          missing: m.noteClashMissing,
          saved: m.noteClashSaved,
        }[clash.kind]
      : null;

  return (
    <>
      <NoteEditorScreen
        status="ready"
        locale={locale}
        initialNote={{ ...initial, body: initial.body ?? '' }}
        fixedBody={formatted ? m.noteTextFormatted : undefined}
        problem={problem}
        unsaved={unsaved !== null}
        onDraftChange={(draft) => form.keepDraft(draft && draftOf(draft))}
        saving={copying}
        onSave={(draft) => finish(form.save(draftOf(draft)))}
        onBack={onClose}
      />
      <Dialog
        testID="note-form-clash"
        visible={question !== null}
        title={
          clash?.kind === 'missing'
            ? m.noteMissingTitle
            : clash?.kind === 'saved'
              ? m.noteSavedTitle
              : m.taskConflictTitle
        }
        description={question ?? undefined}
        confirmLabel={m.noteSaveAsNew}
        confirmTestID="note-form-save-as-new"
        cancelLabel={m.taskDetailKeepEditing}
        onConfirm={() => void saveAsNew()}
        onCancel={form.keepEditing}
      />
    </>
  );
}

function problemText(
  failure: RequestFailure,
  clash: NoteClash | null,
  locale: Locale
): string | null {
  const m = getMessages(locale);
  if (failure === 'stopped') return null;
  switch (failure === 'conflict' ? clash?.kind : null) {
    case 'title':
      return formatMessage(m.noteTitleChanged, {
        title: (clash?.kind === 'title' && clash.title) || m.notesUntitled,
      });
    case 'locked':
      return m.noteLockedElsewhere;
    case 'deleted':
      return noteChangeProblem('gone', locale);
    case 'missing':
    case 'saved':
      return formatMessage(m.taskNotSaved, { reason: '' }).trim();
    default:
      return noteChangeProblem(failure, locale);
  }
}

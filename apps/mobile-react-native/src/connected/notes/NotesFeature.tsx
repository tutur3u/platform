import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler, Linking } from 'react-native';
import { type NoteOffers, noteOffers } from '../../data/note-offers';
import { NotesApi } from '../../data/notes-api';
import {
  type RequestFailure,
  WorkspaceRequests,
} from '../../data/workspace-requests';
import { resolveDefaultTimeZone } from '../../features/habits/habitEntryModel';
import { NoteReadActions } from '../../features/notes/NoteReadActions';
import { NoteListScreen } from '../../features/notes/NoteListScreen';
import { NoteReadScreen } from '../../features/notes/NoteReadScreen';
import type { NoteFolderTab } from '../../features/notes/types';
import { getMessages, type Locale } from '../../l10n';
import type { Note } from '../../data/notes-api';
import type { UnsavedNote } from '../../state/note-form-controller';
import { NotesController } from '../../state/notes-controller';
import { readProblem, screenStatus } from '../requestMessages';
import { NoteFormPage } from './NoteFormPage';
import { noteChangeProblem, noteDeleteProblem } from './noteMessages';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import { useDraftPlace } from '../shell/DraftsContext';
import {
  changedLabel,
  type NoteClock,
  toNoteReading,
  toNoteSummary,
} from './noteItems';

const phoneClock = (): NoteClock => ({
  now: new Date(),
  timeZone: resolveDefaultTimeZone(),
});

/** The person's own notes in one workspace, and one note to read. */
export function NotesFeature({
  workspace,
  api,
  locale,
  onBack,
  clock = phoneClock,
  offers = noteOffers,
}: FeatureProps & {
  readonly clock?: () => NoteClock;
  readonly offers?: NoteOffers;
}) {
  const m = getMessages(locale);
  const drafts = useDraftPlace<UnsavedNote>({ api, workspace }, 'notes');
  const [controller] = useState(
    () =>
      new NotesController(
        workspace.id,
        new NotesApi(
          new WorkspaceRequests({ ...api, base: api.apiBase }),
          api.userId,
          offers
        ),
        () => api.newId().toLowerCase(),
        api.sessionEnded,
        drafts
      )
  );
  const { load, failure, notes, openId, form } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const [tab, setTab] = useState<NoteFolderTab>('inbox');
  const [query, setQuery] = useState('');
  /** What went wrong; without an ID, after the person had left the note. */
  const [trouble, setTrouble] = useState<{
    readonly id: string | null;
    readonly text: string;
  } | null>(null);

  useEffect(() => {
    controller.start();
    return controller.dispose;
  }, [controller]);
  const { refreshing, refresh } = useReload(controller.refresh, {
    onlyOnReturn: true,
    fresh: controller.isFresh,
    paused: form !== null,
  });

  const isOpen = openId !== null;
  useEffect(() => {
    if (!isOpen) return;
    setTrouble(null);
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        controller.closeNote();
        return true;
      }
    );
    return () => subscription.remove();
  }, [controller, isOpen]);

  const items = useMemo(
    () => (notes ?? []).map((note) => toNoteSummary(note, clock(), locale)),
    [clock, notes, locale]
  );
  const open = notes?.find(({ id }) => id === openId) ?? null;
  const reading = useMemo(() => open && toNoteReading(open), [open]);

  const problem = failure ? readProblem(failure, locale) : undefined;
  const banner = notes && failure !== 'offline' ? problem : undefined;
  const attempt = async (
    { id }: Note,
    change: Promise<RequestFailure | null>,
    problemOf: (failure: RequestFailure, locale: Locale) => string
  ) => {
    setTrouble(null);
    const failed = await change;
    if (failed && failed !== 'stopped') {
      const stillOpen = controller.getSnapshot().openId === id;
      setTrouble({
        id: stillOpen ? id : null,
        text: problemOf(failed, locale),
      });
    }
  };
  const reload = () => {
    setTrouble(null);
    refresh();
  };
  const writeNew = () => {
    setTrouble(null);
    // Where the new note will be seen.
    setTab('inbox');
    setQuery('');
    controller.openForm(null);
  };
  const actionsFor = (note: Note) => (
    <NoteReadActions
      locale={locale}
      archived={note.archived}
      onEdit={
        offers.change && note.content
          ? () => controller.openForm(note)
          : undefined
      }
      onToggleArchive={
        offers.change
          ? () =>
              attempt(
                note,
                controller.setArchived(note, !note.archived),
                noteChangeProblem
              )
          : undefined
      }
      // Nobody can see here which note a locked one is.
      onDelete={
        offers.remove && !note.locked
          ? () => attempt(note, controller.remove(note), noteDeleteProblem)
          : undefined
      }
    />
  );

  if (form) {
    return (
      <NoteFormPage
        form={form}
        locale={locale}
        onClose={controller.closeForm}
      />
    );
  }

  const shared = {
    offline: failure === 'offline',
    locale,
    refreshing,
    onRefresh: refresh,
    onRetry: refresh,
  };

  if (isOpen) {
    return (
      <NoteReadScreen
        {...shared}
        // A note that is not in the list any more was deleted elsewhere.
        status={open ? 'ready' : 'error'}
        offline={shared.offline && open !== null}
        onRetry={open ? refresh : undefined}
        errorBanner={banner}
        errorTitle={m.noteGone}
        problem={trouble?.id === openId ? trouble.text : null}
        title={open?.title ?? m.notesTitle}
        updatedLabel={open ? changedLabel(open, clock(), locale) : ''}
        reading={reading}
        actions={
          open && (offers.change || offers.remove) ? actionsFor(open) : null
        }
        onOpenLink={(url) => {
          setTrouble(null);
          Linking.openURL(url).catch(() =>
            setTrouble({ id: openId, text: m.noteLinkFailed })
          );
        }}
        onBack={controller.closeNote}
      />
    );
  }

  return (
    <NoteListScreen
      {...shared}
      status={screenStatus(load, failure, notes !== null)}
      errorBanner={banner ?? (trouble?.id === null ? trouble.text : null)}
      onRefresh={reload}
      onRetry={reload}
      errorDescription={problem}
      activeTab={tab}
      onTabChange={setTab}
      searchQuery={query}
      onSearchChange={setQuery}
      notes={items}
      onCreateNote={notes ? writeNew : undefined}
      onSelectNote={({ id }) => controller.openNote(id)}
      onBack={onBack}
    />
  );
}

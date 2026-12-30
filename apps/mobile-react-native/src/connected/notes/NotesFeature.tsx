import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler, Linking } from 'react-native';
import { NotesApi } from '../../data/notes-api';
import { WorkspaceRequests } from '../../data/workspace-requests';
import { resolveDefaultTimeZone } from '../../features/habits/habitEntryModel';
import { NoteListScreen } from '../../features/notes/NoteListScreen';
import { NoteReadScreen } from '../../features/notes/NoteReadScreen';
import type { NoteFolderTab } from '../../features/notes/types';
import { getMessages } from '../../l10n';
import { NotesController } from '../../state/notes-controller';
import { readProblem, screenStatus } from '../requestMessages';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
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
}: FeatureProps & { readonly clock?: () => NoteClock }) {
  const m = getMessages(locale);
  const [controller] = useState(
    () =>
      new NotesController(
        workspace.id,
        new NotesApi(
          new WorkspaceRequests({ ...api, base: api.apiBase }),
          api.userId
        ),
        () => api.newId().toLowerCase(),
        api.sessionEnded
      )
  );
  const { load, failure, notes, openId } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const [tab, setTab] = useState<NoteFolderTab>('inbox');
  const [query, setQuery] = useState('');
  const [linkFailed, setLinkFailed] = useState(false);

  useEffect(() => {
    controller.start();
    return controller.dispose;
  }, [controller]);
  const { refreshing, refresh } = useReload(controller.refresh, {
    onlyOnReturn: true,
    fresh: controller.isFresh,
  });

  const isOpen = openId !== null;
  useEffect(() => {
    if (!isOpen) return;
    setLinkFailed(false);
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
        problem={linkFailed ? m.noteLinkFailed : null}
        title={open?.title ?? m.notesTitle}
        updatedLabel={open ? changedLabel(open, clock(), locale) : ''}
        reading={reading}
        onOpenLink={(url) => {
          setLinkFailed(false);
          Linking.openURL(url).catch(() => setLinkFailed(true));
        }}
        onBack={controller.closeNote}
      />
    );
  }

  return (
    <NoteListScreen
      {...shared}
      status={screenStatus(load, failure, notes !== null)}
      errorBanner={banner}
      errorDescription={problem}
      activeTab={tab}
      onTabChange={setTab}
      searchQuery={query}
      onSearchChange={setQuery}
      notes={items}
      onSelectNote={({ id }) => controller.openNote(id)}
      onBack={onBack}
    />
  );
}

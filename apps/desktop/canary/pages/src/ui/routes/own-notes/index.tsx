import { watchDraft } from '../../../../../src/page/draft';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import type { Editor } from '@tiptap/react';
import {
  Archive,
  ArchiveRestore,
  ChevronLeft,
  NotebookPen,
  Plus,
  Trash2,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { SideList } from '../../../../../src/shared/side/list';
import { focusSide, hasSide, useSide } from '../../app/side';
import { useEntryAddress } from '../../app/use-entry-address';
import { EmptyState } from '../../components/empty-state';
import {
  FormattedText,
  type JSONContent,
  textSchema,
  toPage,
} from '../../components/formatted-text';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { onChange, onSave } from '../../this-mac';
import {
  addNote,
  bringNoteBack,
  changeNote,
  foundQuery,
  MOST,
  MOST_FOUND,
  type Note,
  NotDone,
  notesKey,
  notesQuery,
  readNote,
  removeNote,
} from './calls';
import { NotesAside } from './notes-aside';
import { onceAtATime } from './once';
import { foundKey, rowsOf, shouldFocusAfterClose, type Tab } from './rows';
import { Saver, type SaverState } from './saver';
import { sideOf } from './side-list';

/** The note that is open. `key` tells one from the next, also before the first save. */
interface Sheet {
  key: number;
  title: string;
  page: JSONContent | null;
  archived: boolean;
  locked: boolean;
  at: number;
}
const NOTHING: Sheet = {
  key: 0,
  title: '',
  page: null,
  archived: false,
  locked: false,
  at: 0,
};
const schema = textSchema();
const TRY_AGAIN = 5_000;
const FOUND_PAUSE = 400;

/** Locked on the web: the text stands there encrypted, and only the web can open it. */
function isLocked(content: string): boolean {
  try {
    return Boolean((JSON.parse(content) as JSONContent).attrs?.tuturuuuLock);
  } catch {
    return false;
  }
}

/** The list on the left, one note on the right. Everything saves by itself, on this Mac. */
export function OwnNotesView() {
  const { t, language } = useI18n();
  /** The list stands in the sidebar of the window, not in this page. */
  const isShared = hasSide();
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>('inbox');
  const [typed, setTyped] = useState('');
  const search = typed.trim();
  const all = useQuery(notesQuery);
  const found = useQuery({
    ...foundQuery(search),
    placeholderData: keepPreviousData,
  });
  const [sheet, setSheet] = useState(NOTHING);
  /** Whether a note is open. On a narrow window the list and the note take turns. */
  const [isOpen, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [saved, setSaved] = useState<SaverState>({
    waits: false,
    saving: false,
  });
  /** Something was moved without an answer, so the note is read again until one comes. */
  const [isUnclear, setUnclear] = useState(false);
  const [foundNotice, setFoundNotice] = useState('');
  const [isArchiveOpen, setArchiveOpen] = useState(false);
  /** Goes up when the search field of the sidebar is to be emptied. */
  const [clears, setClears] = useState(0);
  const now = useRef(sheet);
  /** Counts what was asked to open. Only the last one opens. */
  const asked = useRef(0);
  const editor = useRef<Editor>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const notePane = useRef<HTMLElement>(null);
  const refresh = useMemo(
    () =>
      onceAtATime(async () => {
        const which = { queryKey: notesKey, type: 'active' } as const;
        // An answer that is on its way may be older than the change, so it is awaited and asked for anew.
        if (client.isFetching(which))
          await client.refetchQueries(which, { cancelRefetch: false });
        await client.invalidateQueries(
          { queryKey: notesKey },
          { cancelRefetch: false }
        );
      }),
    [client]
  );
  const saver = useMemo(
    () =>
      new Saver(
        {
          add: async (id, fields) => {
            const added = await addNote(id, fields);
            void refresh();
            return added;
          },
          change: async (id, fields) => {
            const changed = await changeNote(id, fields);
            void refresh();
            return changed;
          },
        },
        setSaved
      ),
    []
  );
  const reason = (error: unknown) =>
    t(`ownNotes.why.${error instanceof NotDone ? error.why : 'failed'}`);
  function notMoved(error: unknown) {
    toast.error(reason(error));
    if (error instanceof NotDone && error.why === 'unknown') setUnclear(true);
  }
  const cannotLeave = () =>
    toast.error(reason(saver.state.failure), {
      description: t('ownNotes.stay'),
    });

  function show(note?: Note) {
    const locked = note ? isLocked(note.content) : false;
    now.current = {
      key: now.current.key + 1,
      title: note?.title ?? '',
      archived: note?.archived === 1,
      locked,
      at: note?.changed_at ?? 0,
      page: locked
        ? null
        : toPage(note?.content ?? { type: 'doc', content: [] }, schema),
    };
    saver.open(note);
    setSheet(now.current);
    setTitle(now.current.title);
  }
  function close(byPerson = false) {
    asked.current += 1;
    const active = document.activeElement;
    const wasInNote = Boolean(active && notePane.current?.contains(active));
    flushSync(() => {
      show();
      setOpen(false);
    });
    const isMoving = shouldFocusAfterClose({
      wasInNote,
      byPerson,
      onBody: document.activeElement === document.body,
    });
    if (!isMoving) return;
    if (!isShared) searchField.current?.focus();
    // The page still knows its last place while the keyboard is in the sidebar.
    else if (document.hasFocus()) focusSide('search');
  }
  useEntryAddress('notes', (id) => void open(id, true));
  async function open(id?: string, fromSearch = false) {
    asked.current += 1;
    const turn = asked.current;
    if (id && isOpen && id === saver.state.id) return;
    if (!(await saver.flush())) return cannotLeave();
    if (turn !== asked.current) return;
    if (!id) {
      show();
      setTab('inbox');
      setTyped('');
      setClears((count) => count + 1);
      setOpen(true);
      requestAnimationFrame(() => titleField.current?.focus());
      return;
    }
    try {
      const current = watchDraft(
        () => now.current.key,
        () => saver.revision
      );
      const note = await readNote(id);
      if (turn !== asked.current || !current()) return;
      // Something may have been written while this one was read.
      if (!(await saver.flush())) return cannotLeave();
      if (turn !== asked.current) return;
      if (!note) {
        if (fromSearch) toast(t('ownNotes.noMatch'));
        return void refresh();
      }
      if (fromSearch) {
        setTab(note.archived === 1 ? 'archive' : 'inbox');
        setTyped('');
        setClears((count) => count + 1);
      }
      show(note);
      setOpen(true);
    } catch (error) {
      toast.error(reason(error));
    }
  }
  const undo = (again: () => Promise<unknown>) => ({
    action: {
      label: t('app.undo'),
      onClick: () => void again().then(refresh, notMoved),
    },
  });
  async function remove(id = saver.state.id, byPerson = false) {
    const { key } = now.current;
    const isThis = isOpen && id === saver.state.id;
    /** Another note may be open before the app answers. */
    const current = watchDraft(
      () => now.current.key,
      () => saver.revision
    );
    const isStill = () => isThis && now.current.key === key && current();
    const { own } = saver;
    if (isThis) {
      // What was just written goes into the trash too, so Undo brings all of it back.
      if (!(await saver.flush())) return cannotLeave();
      // A new note has its ID only now.
      if (isStill()) id = saver.state.id;
    }
    if (!id && isStill()) return close(byPerson);
    try {
      // Another note was opened while this new one was saved. An empty one was never added.
      id ??= (await readNote(own))?.id;
      if (!id) return;
      const gone = id;
      await removeNote(gone);
      // Words written since then stay, and the page says that the note was deleted.
      if (isStill() && !saver.state.waits && !saver.state.saving)
        close(byPerson);
      void refresh();
      toast(
        t('ownNotes.isDeleted'),
        undo(() => bringNoteBack(gone))
      );
      // Written and taken back again: nothing is left to save, so the app is asked whether the note is there.
      if (isStill() && (await saver.flush()) && !(await follow.current()))
        setUnclear(true);
    } catch (error) {
      notMoved(error);
    }
  }
  function moved(id: string, archived: number) {
    void refresh();
    toast(
      t(archived ? 'ownNotes.isArchived' : 'ownNotes.isRestored'),
      undo(() => changeNote(id, { archived: 1 - archived }))
    );
  }
  async function putAway(wanted?: number) {
    const isStill = watchDraft(
      () => now.current.key,
      () => saver.revision
    );
    if (!(await saver.flush())) return cannotLeave();
    if (!isStill()) return;
    const { id } = saver.state;
    if (!id) return;
    const archived = wanted ?? (now.current.archived ? 0 : 1);
    try {
      await changeNote(id, { archived });
      // What was written since then is saved first. If that fails, the page stays and says so.
      if (isStill() && (await saver.flush()) && isStill()) close(true);
      moved(id, archived);
    } catch (error) {
      notMoved(error);
    }
  }
  /** From the menu of a row, so it may be another note than the open one. */
  async function putRowAway(id: string, archived: number) {
    if (isOpen && id === saver.state.id) return putAway(archived);
    try {
      await changeNote(id, { archived });
      moved(id, archived);
    } catch (error) {
      notMoved(error);
    }
  }
  async function discard() {
    try {
      await saver.discard(
        async () => {
          const id = saver.mayBe;
          return id ? readNote(id) : null;
        },
        (note) => {
          if (note) {
            const active = document.activeElement;
            const wasInNote = Boolean(
              active && notePane.current?.contains(active)
            );
            flushSync(() => show(note));
            if (
              shouldFocusAfterClose({
                wasInNote,
                byPerson: true,
                onBody: document.activeElement === document.body,
              })
            )
              titleField.current?.focus();
          } else close(true);
          void refresh();
        }
      );
    } catch (error) {
      toast.error(reason(error));
    }
  }
  useBlocker({
    shouldBlockFn: async () => {
      if (await saver.flush()) return false;
      cannotLeave();
      return true;
    },
    enableBeforeUnload: () => saver.state.waits || saver.state.saving,
  });
  // The app asks for a last save before it closes, restarts or changes the planner. What failed before is tried again:
  // there may be room on the disk by now, and nobody has pressed the button.
  useEffect(() => onSave(() => saver.flush(true)), []);
  /**
   * Changed elsewhere in the app, such as brought back from the trash. A note being written is left alone.
   * False if the app gave no answer.
   */
  const follow = useRef(async () => true);
  follow.current = async () => {
    if (saver.state.failure !== undefined) void saver.flush(true);
    void refresh();
    const { id, waits, saving } = saver.state;
    if (!isOpen || !id || waits || saving) return true;
    const { key } = now.current;
    const current = watchDraft(
      () => now.current.key,
      () => saver.revision
    );
    const note = await readNote(id).catch(() => undefined);
    if (note === undefined) return false;
    if (
      !current() ||
      now.current.key !== key ||
      saver.state.waits ||
      saver.state.saving
    )
      return true;
    if (!note) close();
    else if (
      !saver.holds(note) ||
      (note.archived === 1) !== now.current.archived
    )
      show(note);
    return true;
  };
  // Also comes right after the app was unlocked, and often several times in a row.
  useEffect(() => {
    const again = onceAtATime(() => follow.current());
    return onChange(() => void again());
  }, []);
  useEffect(
    () => () => {
      asked.current += 1;
      void saver.flush();
    },
    []
  );
  // While the app is locked every save is refused. It is tried again until it works.
  const isRefused =
    saved.failure instanceof NotDone &&
    (saved.failure.why === 'failed' || saved.failure.why === 'unknown');
  useEffect(() => {
    if (!isRefused) return;
    const timer = setInterval(() => void saver.flush(true), TRY_AGAIN);
    return () => clearInterval(timer);
  }, [isRefused]);
  useEffect(() => {
    if (!isUnclear) return;
    const timer = setInterval(
      () =>
        void follow.current().then((isAnswered) => {
          if (isAnswered) setUnclear(false);
        }),
      TRY_AGAIN
    );
    return () => clearInterval(timer);
  }, [isUnclear]);

  const isFinding = search !== '';
  const list = isFinding ? found : all;
  const rows =
    all.data && (!isFinding || found.data)
      ? rowsOf(all.data, tab, isFinding ? found.data : undefined)
      : undefined;
  const readyCount =
    isFinding && !found.isPlaceholderData && !found.isError && rows
      ? rows.length
      : undefined;
  useEffect(() => {
    setFoundNotice('');
    if (readyCount === undefined) return;
    const next = t(foundKey(readyCount, MOST_FOUND), { n: readyCount });
    const timer = setTimeout(() => setFoundNotice(next), FOUND_PAUSE);
    return () => clearTimeout(timer);
  }, [search, readyCount, t]);
  // A list that is there stays until a newer one comes.
  const failed = [all, list].find(({ isError, data }) => isError && !data);
  const nothing = all.data?.length === 0;
  const isShown = sheet.page !== null;
  const status =
    saved.failure !== undefined || !isShown
      ? ''
      : saved.waits || saved.saving
        ? t('ownNotes.saving')
        : saved.id
          ? t('ownNotes.saved')
          : '';
  const isMost = isFinding
    ? (found.data?.length ?? 0) >= MOST_FOUND
    : (all.data?.length ?? 0) >= MOST;
  const hint = isMost
    ? t(isFinding ? 'ownNotes.mostFound' : 'ownNotes.most')
    : undefined;
  const current = isOpen ? saved.id : undefined;
  const fault = failed ? reason(failed.error) : undefined;
  const isAnswered =
    failed !== undefined ||
    (rows !== undefined && !(isFinding && found.isPlaceholderData));
  const before = useRef<SideList>(null);
  // While a search is on its way, the rows of the words before it stay.
  const side = useMemo(() => {
    if (!isShared) return null;
    if (!isAnswered && before.current)
      return { ...before.current, selected: current, heard: undefined };
    before.current = sideOf(
      {
        all: all.data,
        found: isFinding ? found.data : undefined,
        answers: typed,
        clears,
        isArchiveOpen,
        selected: current,
        fault,
        hint,
        heard: foundNotice,
      },
      { t, language }
    );
    return before.current;
  }, [
    all.data,
    found.data,
    isAnswered,
    isFinding,
    typed,
    clears,
    isArchiveOpen,
    current,
    fault,
    hint,
    foundNotice,
    t,
    language,
  ]);
  useSide(side, (event) => {
    if (event.is === 'open') void open(event.id);
    else if (event.is === 'search') setTyped(event.text);
    else if (event.is === 'fold') setArchiveOpen(!event.isFolded);
    else if (event.is === 'do')
      void (event.action === 'new' ? open() : failed?.refetch());
    else if (event.action === 'delete') void remove(event.id);
    else void putRowAway(event.id, event.action === 'archive' ? 1 : 0);
  });
  const archiveWords = t(
    sheet.archived ? 'ownNotes.restore' : 'ownNotes.putAway'
  );
  return (
    // ⌘N and ⌘F belong to the page while it is open.
    <div
      className="flex h-full min-h-0"
      onKeyDown={(event) => {
        if (!event.metaKey || event.shiftKey || event.altKey || event.ctrlKey)
          return;
        if (event.key === 'n') {
          event.preventDefault();
          void open();
        }
        if (event.key === 'f' && isShared) {
          event.preventDefault();
          focusSide('search');
        } else if (event.key === 'f' && searchField.current?.offsetParent) {
          event.preventDefault();
          searchField.current.select();
        }
      }}
    >
      {!isShared && (
        <NotesAside
          rows={rows}
          tab={tab}
          typed={typed}
          isFinding={isFinding}
          isOpen={isOpen}
          current={current}
          hint={hint}
          heard={foundNotice}
          fault={fault}
          searchField={searchField}
          onTab={setTab}
          onType={setTyped}
          onAgain={() => void failed?.refetch()}
          onOpen={(id) => void open(id)}
          onRemove={(id) => void remove(id)}
        />
      )}
      <section
        ref={notePane}
        data-keeps-scroll=""
        aria-label={
          isOpen ? title.trim() || t('ownNotes.untitled') : t('ownNotes.title')
        }
        className={`${isOpen || isShared ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col overflow-y-auto`}
      >
        <Page className="flex flex-1 flex-col pb-24 md:pb-24">
          {isOpen ? (
            <>
              <div className="flex min-h-9 items-center gap-1">
                {!isShared && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="-ml-2 md:hidden"
                    onClick={() =>
                      void saver.flush().then((done) => {
                        if (done) close(true);
                        else cannotLeave();
                      })
                    }
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t('ownNotes.back')}
                  </Button>
                )}
                <span
                  role="status"
                  className="mr-auto text-muted-foreground text-xs"
                >
                  {status}
                </span>
                {saved.id && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={archiveWords}
                    title={archiveWords}
                    onClick={() => void putAway()}
                  >
                    {sheet.archived ? (
                      <ArchiveRestore aria-hidden="true" className="size-4" />
                    ) : (
                      <Archive aria-hidden="true" className="size-4" />
                    )}
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={t('ownNotes.delete')}
                  title={t('ownNotes.delete')}
                  onClick={() => void remove(undefined, true)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </div>
              <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
                {saved.failure !== undefined && (
                  <div
                    role="alert"
                    className="mb-4 space-y-2 rounded-lg border border-destructive/50 p-3 text-sm"
                  >
                    <p>
                      <strong>{t('ownNotes.notSaved')}</strong>{' '}
                      {reason(saved.failure)}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void saver.flush(true)}>
                        {t('app.retry')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void discard()}
                      >
                        {t('ownNotes.throwAway')}
                      </Button>
                    </div>
                  </div>
                )}
                <input
                  ref={titleField}
                  data-saves-itself=""
                  readOnly={!isShown}
                  maxLength={255}
                  aria-label={t('ownNotes.name')}
                  placeholder={t('ownNotes.untitled')}
                  value={title}
                  className="w-full bg-transparent py-2 font-semibold text-2xl tracking-tight outline-none placeholder:text-muted-foreground"
                  onChange={({ target: { value } }) => {
                    setTitle(value);
                    saver.write({ title: value });
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.nativeEvent.isComposing ||
                      (event.key !== 'Enter' && event.key !== 'ArrowDown')
                    )
                      return;
                    event.preventDefault();
                    // At once: `commands.focus` waits a moment, and the next letters would still go into the title.
                    editor.current?.commands.setTextSelection(0);
                    editor.current?.view.focus();
                  }}
                />
                {sheet.page ? (
                  <FormattedText
                    key={sheet.key}
                    page={sheet.page}
                    label={t('ownNotes.text')}
                    placeholder={t('ownNotes.write')}
                    editorRef={editor}
                    onWrite={(read) =>
                      saver.write({ read: () => JSON.stringify(read()) })
                    }
                    onFile={() => toast(t('text.noFiles'))}
                    onLeaveUp={() => titleField.current?.focus()}
                  />
                ) : (
                  <p
                    role="status"
                    className="rounded-lg border border-dashed p-6 text-muted-foreground text-sm"
                  >
                    {t(sheet.locked ? 'ownNotes.locked' : 'ownNotes.closed')}
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="m-auto w-full max-w-lg">
              <EmptyState
                icon={NotebookPen}
                title={t(nothing ? 'ownNotes.first' : 'ownNotes.choose')}
                hint={t(nothing ? 'ownNotes.firstHint' : 'ownNotes.here')}
              >
                <Button onClick={() => void open()}>
                  <Plus aria-hidden="true" />
                  {t('ownNotes.new')}
                </Button>
              </EmptyState>
            </div>
          )}
        </Page>
      </section>
    </div>
  );
}

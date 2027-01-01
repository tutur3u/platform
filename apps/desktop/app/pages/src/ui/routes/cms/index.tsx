import type { Source } from '../../../../../src/shared/places/contract';
import { WorkspaceCms } from './workspace';
import { watchDraft } from '../../../../../src/page/draft';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import {
  ChevronLeft,
  FilePlus2,
  FolderPlus,
  LayoutTemplate,
  Search,
  Settings2,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { isInSide, useSide } from '../../app/side';
import { EmptyState } from '../../components/empty-state';
import { Loading } from '../../components/loading';
import { Page, PAGE_X } from '../../components/page';
import { useI18n } from '../../i18n';
import { onChange, onSave } from '../../this-mac';
import { useAddress } from './address';
import {
  bringBack,
  cmsKey,
  entriesQuery,
  type Kind,
  MOST,
  NotDone,
  readOne,
  removeOne,
  sectionQuery,
  sectionsQuery,
} from './calls';
import { EntryEditor } from './entry-editor';
import type { EntryContent, Kept, Row, SectionContent } from './model';
import { NewSection } from './new-section';
import { oneAtATime } from './once';
import { useReason } from './reason';
import { SectionEditor } from './section-editor';
import { saveAll } from './sheet';
import { cmsList } from './side-list';
import { type Leaving, messageOf } from './use-sheet';

/** One sheet on the right side. `turn` tells one new draft from the next. */
type Open =
  | { is: 'entry'; first?: Kept<EntryContent>; turn: number }
  | { is: 'section'; turn: number };
/** Those that are there. Only one is shown; the others were left while they still saved themselves. */
interface Sheets {
  shown?: number;
  all: Open[];
}

function Rows({
  rows,
  current,
  onOpen,
  note,
}: {
  rows: Row[];
  current?: string;
  onOpen: (id: string) => void;
  note?: (row: Row) => string;
}) {
  const { t } = useI18n();
  return (
    <ul className="px-1 md:px-3">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            aria-current={current === row.id || undefined}
            onClick={() => onOpen(row.id)}
            className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${current === row.id ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-sm">
                {row.title.trim() || t('cms.untitled')}
              </span>
              {row.line && (
                <span className="block truncate text-muted-foreground text-xs">
                  {row.line}
                </span>
              )}
            </span>
            {note && (
              <span className="shrink-0 text-muted-foreground text-xs">
                {note(row)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Sections and their content on the left, one of them on the right. All of it is a draft on this Mac. */
export function CmsView({ source, chosen }: {
  source?: Source; chosen?: string;
} = {}) {
  return source?.place.is === 'workspace'
    ? <WorkspaceCms key={source.place.word} source={source} />
    : <MacCms chosen={chosen} />;
}

function MacCms({ chosen: first }: { chosen?: string } = {}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const reason = useReason();
  const sections = useQuery(sectionsQuery);
  const entries = useQuery(entriesQuery);
  const [chosen, setChosen] = useState(first);
  const section = useQuery({
    ...sectionQuery(chosen ?? ''),
    enabled: Boolean(chosen),
  });
  const [view, setView] = useState<Sheets>({ all: [] });
  const [making, setMaking] = useState(false);
  const [typed, setTyped] = useState('');
  const [shared] = useState(() => isInSide('cms'));
  const [clears, setClears] = useState(0);
  const now = useRef(view);
  const sheets = useRef(new Map<number, Leaving>());
  const turn = useRef(0);
  const known = useRef<Kept<SectionContent>>(undefined);

  const put = (next: Sheets) => {
    now.current = next;
    setView(next);
  };
  const setOpen = (one?: Open) =>
    put({ shown: one?.turn, all: one ? [one] : [] });
  const bring = (number: number) => {
    if (now.current.all.some((one) => one.turn === number))
      put({ ...now.current, shown: number });
  };
  const drop = (number: number) =>
    put({
      shown: now.current.shown === number ? undefined : now.current.shown,
      all: now.current.all.filter((one) => one.turn !== number),
    });

  const [refresh] = useState(() =>
    oneAtATime(async () => {
      // One that began before the change may have missed it.
      if (client.isFetching({ queryKey: cmsKey }))
        await client.invalidateQueries(
          { queryKey: cmsKey },
          { cancelRefetch: false }
        );
      await client.invalidateQueries(
        { queryKey: cmsKey },
        { cancelRefetch: false }
      );
    })
  );
  const waits = () =>
    [...sheets.current.values()].some((sheet) => sheet.waits());
  /**
   * False when something typed could not be saved. Then that is shown, and nothing else opens. `mine` is the number of
   * the click that asks: when a newer one came meanwhile, that one has the say.
   */
  async function mayLeave(mine?: number) {
    const stuck = await saveAll(sheets.current);
    if (mine !== undefined && turn.current !== mine) return false;
    if (stuck === undefined) return true;
    bring(stuck);
    const sheet = sheets.current.get(stuck);
    toast.error(
      t('cms.notSaved'),
      sheet?.onlyHeld()
        ? {
            id: messageOf(stuck),
            description: t('cms.fieldStays'),
            action: {
              label: t('cms.discard'),
              onClick: () => void sheet.discard(),
            },
          }
        : { id: messageOf(stuck), description: t('cms.stay') }
    );
    return false;
  }
  useBlocker({
    shouldBlockFn: async () => !(await mayLeave(++turn.current)),
    enableBeforeUnload: waits,
  });
  // Before the app closes, what waits is saved, and what can't be saved is shown.
  const closing = useRef(mayLeave);
  closing.current = mayLeave;
  useEffect(() => onSave(() => closing.current()), []);
  // Another window may have changed the lists, or the app was unlocked.
  useEffect(() => onChange(() => void refresh()), []);

  async function choose(id?: string) {
    if (!(await mayLeave(++turn.current))) return;
    setOpen(undefined);
    setTyped('');
    setClears((n) => n + 1);
    setChosen(id);
  }
  /** At once, so that no key is lost. Those before save themselves meanwhile, and say so if that fails. */
  async function openNew() {
    const mine = ++turn.current;
    if (
      [...sheets.current.values()].some(
        (sheet) => sheet.waits() && !sheet.canFinish()
      ) &&
      !(await mayLeave(mine))
    )
      return;
    const left = [...sheets.current].filter(([, sheet]) => sheet.waits());
    const next: Open = { is: 'entry', turn: mine };
    flushSync(() =>
      put({
        shown: mine,
        all: [
          ...now.current.all.filter((one) =>
            left.some(([number]) => number === one.turn)
          ),
          next,
        ],
      })
    );
    await Promise.all(
      left.map(async ([number, sheet]) => {
        const isSaved = await sheet.flush();
        if (now.current.shown === number) return;
        if (isSaved) drop(number);
        else
          toast.error(t('cms.notSaved'), {
            id: messageOf(number),
            description: t('cms.stay'),
            action: { label: t('cms.show'), onClick: () => bring(number) },
          });
      })
    );
  }
  async function openEntry(id: string) {
    const mine = ++turn.current;
    try {
      let first: Kept<EntryContent> | null;
      // Somebody may go on typing in the one before while this one is read, and that can be this same one.
      do {
        if (!(await mayLeave(mine))) return;
        first = await readOne('cms-entry', id);
        if (turn.current !== mine) return;
      } while (waits());
      if (!first) return void refresh();
      setOpen({ is: 'entry', first, turn: mine });
    } catch (error) {
      toast.error(reason(error));
    }
  }
  /** What an address names: an entry, or a section. False when the page stays as it was. */
  async function arrive(id: string) {
    const mine = ++turn.current;
    try {
      let first: Kept<EntryContent> | null;
      let around: Kept<SectionContent> | null;
      // As above: somebody may go on typing while these are read.
      do {
        if (!(await mayLeave(mine))) return false;
        first = await readOne('cms-entry', id);
        const inside = first ? first.parent : id;
        around = inside
          ? await client.fetchQuery({ ...sectionQuery(inside), staleTime: 0 })
          : null;
        if (turn.current !== mine) return false;
      } while (waits());
      if (!around) throw new NotDone('gone');
      setTyped('');
      setClears((n) => n + 1);
      setChosen(around.id);
      setOpen(first ? { is: 'entry', first, turn: mine } : undefined);
      return true;
    } catch (error) {
      if (turn.current !== mine) return false;
      const isGone = error instanceof NotDone && error.why === 'gone';
      toast.error(isGone ? t('cms.notThere') : reason(error));
      return false;
    }
  }
  async function openSettings() {
    const mine = ++turn.current;
    do {
      if (!(await mayLeave(mine))) return;
      await section.refetch();
      if (turn.current !== mine) return;
    } while (waits());
    setOpen({ is: 'section', turn: mine });
  }
  async function remove(kind: Kind, id: string, number: number) {
    try {
      const sheet = () => sheets.current.get(number);
      const current = watchDraft(sheet, () => sheet()?.now().draft);
      await removeOne(kind, id);
      // Something else may have been opened meanwhile, and that stays with its words.
      const isAlone = now.current.all.every((one) => one.turn === number);
      const mayClose = current() && !sheet()?.waits();
      if (mayClose) drop(number);
      if (kind === 'cms-collection' && isAlone && mayClose)
        setChosen((one) => (one === id ? undefined : one));
      void refresh();
      toast(t(kind === 'cms-entry' ? 'cms.deleted' : 'cms.sectionDeleted'), {
        action: {
          label: t('app.undo'),
          onClick: () =>
            void bringBack(kind, id).then(refresh, (error) =>
              toast.error(
                kind === 'cms-entry' &&
                  error instanceof NotDone &&
                  error.why === 'gone'
                  ? t('cms.notBack')
                  : reason(error)
              )
            ),
        },
      });
    } catch (error) {
      toast.error(reason(error));
    }
  }

  const failed = sections.error ?? entries.error ?? section.error;
  // Only a list that was read can say that there is none.
  const hasNone = sections.data?.length === 0 && !sections.error;
  const all = entries.data ?? [];
  const inside = all.filter(({ parent }) => parent === chosen);
  const hasNoEntries =
    entries.data !== undefined && inside.length === 0 && !entries.error;
  const words = typed.trim().toLocaleLowerCase();
  const shown = words
    ? inside.filter(({ title, line }) =>
        `${title}\n${line}`.toLocaleLowerCase().includes(words)
      )
    : inside;
  const loading =
    !sections.data ||
    !entries.data ||
    (chosen !== undefined && section.isPending);
  const open = view.all.find((one) => one.turn === view.shown);
  const current =
    open?.is === 'entry'
      ? (sheets.current.get(open.turn)?.now().id ?? open.first?.id)
      : undefined;
  useAddress(current ?? chosen, arrive);
  if (section.data) known.current = section.data;
  // A section that was deleted elsewhere stays while something in it is open, with the text that nobody has saved.
  const here =
    section.data ??
    (view.all.length && known.current?.id === chosen
      ? known.current
      : undefined);
  const name =
    sections.data?.find(({ id }) => id === chosen)?.title ?? here?.title ?? '';
  const list = useMemo(() => {
    if (!shared) return null;
    const data = cmsList(
      sections.data ?? [],
      entries.data ?? [],
      chosen,
      current,
      typed,
      clears,
      t
    );
    if (failed)
      return {
        ...data,
        groups: [],
        selected: undefined,
        message: {
          text: t('cms.notRead'),
          isFault: true,
          action: { id: 'retry', text: t('app.retry') },
        },
      };
    return loading ? { ...data, isLoading: true, message: undefined } : data;
  }, [
    shared,
    sections.data,
    entries.data,
    chosen,
    current,
    typed,
    clears,
    t,
    failed,
    loading,
  ]);
  useSide(list, (event) => {
    if (!shared || making) return;
    if (event.is === 'do' && event.action === 'retry') void refresh();
    if (event.is === 'search' && chosen) setTyped(event.text);
    if (event.is !== 'open' || loading || failed) return;
    if (chosen) {
      if (shown.some((row) => row.id === event.id)) void openEntry(event.id);
    } else if (sections.data?.some((row) => row.id === event.id)) {
      void choose(event.id);
    }
  });
  const back = () =>
    void mayLeave(++turn.current).then((may) => {
      if (may) setOpen(undefined);
    });
  return (
    <div
      className={
        shared ? 'flex h-full min-h-0 flex-col' : 'flex h-full min-h-0'
      }
    >
      <aside
        aria-label={t('cms.name')}
        className={
          shared
            ? 'shrink-0'
            : `${open ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col md:w-72 md:border-r`
        }
      >
        <header
          data-page=""
          className={`flex items-center gap-1 pt-4 pb-2 md:pt-6 ${PAGE_X}`}
        >
          {chosen && (
            <Button
              size="icon"
              variant="ghost"
              className="-ml-2 size-8"
              aria-label={t('cms.allSections')}
              title={t('cms.allSections')}
              onClick={() => void choose()}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
          )}
          <h1 className="mr-auto min-w-0 truncate font-semibold text-lg">
            {chosen ? name : t('cms.sections')}
          </h1>
          {chosen ? (
            <>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('cms.sectionSettings')}
                title={t('cms.sectionSettings')}
                disabled={!here}
                onClick={() => void openSettings()}
              >
                <Settings2 aria-hidden="true" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('cms.new')}
                title={t('cms.new')}
                disabled={!here}
                onClick={() => void openNew()}
              >
                <FilePlus2 aria-hidden="true" />
              </Button>
            </>
          ) : (
            <Button
              size="icon"
              variant="ghost"
              aria-label={t('cms.newSection')}
              title={t('cms.newSection')}
              onClick={() => setMaking(true)}
            >
              <FolderPlus aria-hidden="true" />
            </Button>
          )}
        </header>
        {!shared && chosen && inside.length > 0 && (
          <div className={`relative pb-2 ${PAGE_X}`}>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-2.5 left-7 size-4 text-muted-foreground md:left-9"
            />
            <Input
              type="search"
              className="pl-9"
              maxLength={200}
              aria-label={t('cms.search')}
              placeholder={t('app.find')}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        )}
        <div
          hidden={shared}
          data-keeps-scroll=""
          className="min-h-0 flex-1 overflow-y-auto pb-24"
        >
          {failed && (
            <div role="alert" className={`space-y-2 py-4 text-sm ${PAGE_X}`}>
              <p>
                <strong>{t('cms.notRead')}</strong> {reason(failed)}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void refresh()}
              >
                {t('app.retry')}
              </Button>
            </div>
          )}
          {shared ? null : loading ? (
            failed ? null : (
              <Loading className="p-4" />
            )
          ) : !chosen ? (
            sections.data!.length ? (
              <Rows
                rows={sections.data!}
                onOpen={(id) => void choose(id)}
                note={({ id }) =>
                  String(all.filter(({ parent }) => parent === id).length)
                }
              />
            ) : hasNone ? (
              <p
                role="status"
                className={`py-4 text-muted-foreground text-sm ${PAGE_X}`}
              >
                {t('cms.noSections')}
              </p>
            ) : null
          ) : shown.length ? (
            <Rows
              rows={shown}
              current={current}
              onOpen={(id) => void openEntry(id)}
            />
          ) : inside.length || hasNoEntries ? (
            <p
              role="status"
              className={`py-4 text-muted-foreground text-sm ${PAGE_X}`}
            >
              {t(inside.length ? 'cms.noMatch' : 'cms.none')}
            </p>
          ) : null}
          {!shared && all.length >= MOST && (
            <p className="p-4 text-muted-foreground text-xs">{t('cms.most')}</p>
          )}
        </div>
      </aside>
      <section
        data-keeps-scroll=""
        aria-label={name || t('cms.name')}
        className={`${shared || open ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col overflow-y-auto`}
      >
        <Page className="flex flex-1 flex-col pb-24 md:pb-24">
          {here &&
            view.all.map((one) => {
              const place = { number: one.turn, sheets, onSaved: refresh };
              return (
                <div
                  key={one.turn}
                  className={one === open ? 'contents' : 'hidden'}
                >
                  {one.is === 'entry' ? (
                    <EntryEditor
                      first={one.first}
                      section={here}
                      isSectionGone={section.data === null}
                      place={place}
                      onBack={back}
                      onRemove={(id) => remove('cms-entry', id, one.turn)}
                      onClose={() => drop(one.turn)}
                    />
                  ) : (
                    <SectionEditor
                      first={here}
                      place={place}
                      onBack={back}
                      onRemove={(id) => remove('cms-collection', id, one.turn)}
                      onClose={() => {
                        drop(one.turn);
                        setChosen(undefined);
                      }}
                    />
                  )}
                </div>
              );
            })}
          {!(open && here) && (chosen || sections.data?.length || hasNone) && (
            <div className="m-auto w-full max-w-lg">
              <EmptyState
                icon={LayoutTemplate}
                title={t(
                  chosen
                    ? 'cms.chooseEntry'
                    : hasNone
                      ? 'cms.first'
                      : 'cms.chooseSection'
                )}
                hint={t('cms.here')}
              >
                {chosen ? (
                  <Button disabled={!here} onClick={() => void openNew()}>
                    <FilePlus2 aria-hidden="true" />
                    {t('cms.new')}
                  </Button>
                ) : (
                  <Button onClick={() => setMaking(true)}>
                    <FolderPlus aria-hidden="true" />
                    {t('cms.newSection')}
                  </Button>
                )}
              </EmptyState>
            </div>
          )}
        </Page>
      </section>
      <NewSection
        open={making}
        onOpenChange={setMaking}
        onMade={({ id }) => {
          void refresh();
          void choose(id);
        }}
        onLate={() => void refresh()}
      />
    </div>
  );
}

import type { Source } from '../../../../../src/shared/places/contract';
import { WorkspaceForms } from './workspace';
import { watchDraft } from '../../../../../src/page/draft';
import { useQuery } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import {
  ClipboardList,
  Copy,
  FilePlus2,
  FlaskConical,
  Pencil,
  Send,
  Trash2,
  Upload,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  searchWords,
  type SideEvent,
} from '../../../../../src/shared/side/list';
import { usePlace } from '../../app/place';
import { focusSide, hasSide, useSide } from '../../app/side';
import { EmptyState } from '../../components/empty-state';
import { Loading } from '../../components/loading';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { onChange, onSave } from '../../this-mac';
import { Builder } from './builder';
import {
  addForm,
  bringFormBack,
  changeForm,
  formsQuery,
  readKept,
  removeForm,
} from './calls';
import {
  type Draft,
  fromFile,
  fromKept,
  LONGEST,
  newDraft,
  problemsOf,
  toKept,
  withNewIds,
} from './draft';
import { keeper } from './keeper';
import { NotDone } from './not-done';
import { Saver } from './saver';
import { formsShortcut, formsSideOf, isKnownFormId } from './side-list';
import { formsSideText } from './side-texts';
import { TryOutView } from './try-out';
import { type Gone, Steps } from './undo';
import { useForms } from './use-forms';
import { plain, toWords } from './words';

/** About a second after the last key, as the store asks for. */
const PAUSE = 1_000;
const STAY = 'forms-stay';
interface Open {
  id: string;
  saver: Saver<Draft>;
  /** The new form that this one was once to be saved as. */
  rescue?: string;
}

/** One form, named by the address. It saves by itself, on this Mac. */
export function FormsView({ source }: {
  source?: Source;
} = {}) {
  return source?.place.is === 'workspace'
    ? <WorkspaceForms key={source.place.word} source={source} />
    : <MacForms />;
}

function MacForms() {
  const { t, language } = useI18n();
  const [, id] = usePlace();
  const list = useQuery(formsQuery);
  const { words, refresh, reason, go, make } = useForms();
  const isShared = hasSide();
  const [open, setOpen] = useState<Open>();
  const [unread, setUnread] = useState<string>();
  const [round, setRound] = useState(0);
  const [, redraw] = useState(0);
  const [trying, setTrying] = useState(false);
  const [asking, setAsking] = useState(false);
  const [query, setQuery] = useState('');
  const [clears, setClears] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    title: string;
    epoch: number;
  } | null>(null);
  const now = useRef(open);
  const rowsRef = useRef(list.data);
  rowsRef.current = list.data;
  const epochRef = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const steps = useRef(new Steps());
  const offered = useRef<string>(undefined);

  const forget = () => {
    steps.current.clear();
    const shown = offered.current;
    offered.current = undefined;
    // Without a name it would dismiss every message.
    if (shown !== undefined) toast.dismiss(shown);
  };
  /** Offers for ten seconds to undo the newest step, and then the one before it. It belongs to the open form only. */
  function offer(saver: Saver<Draft>) {
    const { newest } = steps.current;
    if (!newest) return;
    if (offered.current !== undefined) toast.dismiss(offered.current);
    const shown: string = crypto.randomUUID();
    offered.current = shown;
    const end = () => {
      if (offered.current === shown) forget();
    };
    toast(t(`forms.gone.${newest}`), {
      id: shown,
      duration: 10_000,
      onAutoClose: end,
      onDismiss: end,
      action: {
        label: t('app.undo'),
        onClick: () => {
          if (offered.current !== shown || now.current?.saver !== saver) return;
          offered.current = undefined;
          // While somebody tries the form out it stands still.
          setTrying(false);
          saver.edit(steps.current.undoNewest(saver.value));
          offer(saver);
        },
      },
    });
  }
  function edit(saver: Saver<Draft>, next: Draft, gone?: Gone) {
    const was = saver.value;
    saver.edit(next);
    if (!gone || next === was) return;
    steps.current.add(was, next, gone);
    offer(saver);
  }
  useEffect(() => forget, []);

  function show(kept?: { id: string; changed_at: number }, draft?: Draft) {
    const save = keeper(kept?.id ?? '', kept?.changed_at ?? 0, {
      read: readKept,
      change: changeForm,
    });
    const next: Open | undefined =
      kept && draft
        ? {
            id: kept.id,
            saver: new Saver(
              draft,
              async (value) => {
                await save(toKept(value));
                void refresh();
              },
              () => redraw((count) => count + 1)
            ),
          }
        : undefined;
    now.current = next;
    forget();
    setOpen(next);
    setUnread(undefined);
    setTrying(false);
    setAsking(false);
  }
  // The address changes only once the form before is saved: see `useBlocker` below.
  useEffect(() => {
    if (now.current && now.current.id === id) return;
    show();
    if (!id) return;
    let isHere = true;
    readKept(id).then(
      (kept) => {
        if (!isHere) return;
        const read = kept && fromKept(kept);
        if (read?.ok) show(kept!, read.draft);
        else setUnread(t(read ? `forms.unread.${read.why}` : 'forms.gone'));
      },
      (error) => {
        if (isHere) setUnread(reason(error));
      }
    );
    return () => {
      isHere = false;
    };
  }, [id, round]);
  /** Drops what is on the screen and reads the form as it is kept. */
  const again = () => {
    show();
    setRound((count) => count + 1);
  };

  const flush = async (once = false) =>
    (await now.current?.saver.flush(once)) ?? true;
  const cannotLeave = () =>
    toast.error(reason(now.current?.saver.failure), {
      id: STAY,
      description: t('forms.stay'),
    });
  /** For a form that can't be saved where it is. What is on the screen becomes a new form. */
  async function rescue() {
    const old = now.current!;
    const { saver } = old;
    const { value } = saver;
    const isAgain = old.rescue !== undefined;
    old.rescue ??= crypto.randomUUID();
    const copy = withNewIds(value);
    try {
      const kept = await addForm(toKept(copy), old.rescue);
      void refresh();
      if (now.current?.saver !== saver) return;
      show(kept, copy);
      // Typed while the copy was made, or since a first try that did arrive.
      if (isAgain || saver.value !== value)
        now.current.saver.edit(withNewIds(saver.value));
      go(kept.id);
    } catch (error) {
      // Refused for good, for example because it is in the trash already.
      if (
        error instanceof NotDone &&
        (error.why === 'not-allowed' || error.why === 'gone')
      )
        old.rescue = undefined;
      toast.error(reason(error));
    }
  }
  async function duplicate(which?: string) {
    const at = epochRef.current;
    if (!(await flush())) return cannotLeave();
    if (epochRef.current !== at) return;
    let source: Draft | undefined;
    if (!which || now.current?.id === which) {
      source = now.current?.saver.value;
    } else {
      try {
        const current = watchDraft(
          () => now.current,
          () => now.current?.saver.value
        );
        const kept = await readKept(which);
        if (epochRef.current !== at || !current()) return;
        const parsed = kept && fromKept(kept);
        if (!parsed?.ok) {
          toast.error(t(parsed ? `forms.unread.${parsed.why}` : 'forms.gone'));
          return;
        }
        source = parsed.draft;
      } catch (error) {
        if (epochRef.current === at) toast.error(goneOr(error));
        return;
      }
    }
    if (!source) return;
    const title = toWords(t('forms.copyOf', { name: name(source.title) }));
    await make({
      ...withNewIds(source),
      title: title.length > 4_000 ? source.title : title,
    });
  }
  async function bringInFile(chosen?: File) {
    if (!chosen) return;
    const read =
      chosen.size > 4 * LONGEST
        ? null
        : fromFile(await chosen.text().catch(() => ''));
    if (!read) return void toast.error(t('forms.badFile'));
    if ((await make(read.draft)) && read.leftOut)
      toast(t('forms.leftOut'), { duration: 15_000 });
  }
  const goneOr = (error: unknown) =>
    error instanceof NotDone && error.why === 'gone'
      ? t('forms.gone')
      : reason(error);
  async function remove(which: string, expectedEpoch?: number) {
    const at = expectedEpoch ?? epochRef.current;
    if (epochRef.current !== at) return;
    if (!(await flush())) return cannotLeave();
    if (epochRef.current !== at) return;
    const current = watchDraft(
      () => now.current,
      () => now.current?.saver.value
    );
    try {
      await removeForm(which);
    } catch (error) {
      if (epochRef.current === at) toast.error(goneOr(error));
      return;
    }
    const wasOpen = current() && now.current?.id === which;
    if (wasOpen) {
      show();
      go();
    }
    void refresh();
    if (isShared && wasOpen) focusSide('selected');
    toast(t('forms.deleted'), {
      action: {
        label: t('app.undo'),
        onClick: () =>
          void bringFormBack(which).then(refresh, (error) =>
            toast.error(goneOr(error))
          ),
      },
    });
  }

  const saver = open?.saver;
  const draft = saver?.value;
  useEffect(() => {
    if (!saver?.isDirty || saver.isBusy || saver.failure !== undefined) return;
    const timer = setTimeout(() => void saver.flush(), PAUSE);
    return () => clearTimeout(timer);
  });
  // The message goes with its reason.
  const hasFailed = saver?.failure !== undefined;
  useEffect(() => {
    if (!hasFailed) toast.dismiss(STAY);
  }, [hasFailed]);
  useEffect(() => onSave(() => flush()), []);
  // Something changed, such as by an import, or the app was unlocked. What the
  // lock cut off is done now, and what is typed stays as it is.
  const signal = useRef(async () => {});
  useEffect(() => {
    signal.current = async () => {
      epochRef.current += 1;
      setPendingDelete(null);
      void refresh();
      if (unread) return again();
      const saver = now.current?.saver;
      // One that the lock cut off may not have said so yet.
      await saver?.settled();
      if (now.current?.saver !== saver) return;
      const failure = saver?.failure;
      if (
        failure instanceof NotDone &&
        (failure.why === 'unknown' || failure.why === 'failed')
      )
        void flush(true);
    };
  });
  useEffect(() => onChange(() => void signal.current()), []);
  useBlocker({
    shouldBlockFn: async () => {
      if (await flush()) return false;
      cannotLeave();
      return true;
    },
    enableBeforeUnload: () =>
      Boolean(now.current?.saver.isDirty || now.current?.saver.isBusy),
  });
  const problems = useMemo(() => (draft ? problemsOf(draft) : []), [draft]);
  const name = (title: string) => plain(title) || t('forms.untitled');
  const isStale =
    saver?.failure instanceof NotDone &&
    (saver.failure.why === 'changed' || saver.failure.why === 'gone');

  const sideFault = list.isError ? reason(list.error) : undefined;
  const side = useMemo(
    () =>
      isShared
        ? formsSideOf(
            {
              all: list.data,
              answers: query,
              clears,
              selected: id || undefined,
              fault: sideFault,
            },
            { t, language }
          )
        : null,
    [isShared, list.data, query, clears, id, sideFault, t, language]
  );

  const createNew = async () => {
    const at = epochRef.current;
    if (!(await flush())) return cannotLeave();
    if (epochRef.current !== at) return;
    // The words of a search could hide the new form.
    setQuery('');
    setClears((count) => count + 1);
    await make(newDraft(words));
  };

  const handleSideEvent = (event: SideEvent) => {
    if (event.is === 'search') {
      setQuery(searchWords(event.text));
      return;
    }
    if (event.is === 'do') {
      if (event.action === 'new') void createNew();
      else if (event.action === 'again') void list.refetch();
      return;
    }
    if (event.is === 'fold') return;
    if (!isKnownFormId(rowsRef.current, event.id)) return;
    if (event.is === 'open') {
      if (event.id === id) return;
      const at = epochRef.current;
      void flush().then((saved) => {
        if (!saved) return void cannotLeave();
        if (epochRef.current !== at) return;
        if (!isKnownFormId(rowsRef.current, event.id)) return;
        go(event.id);
      });
      return;
    }
    if (event.is === 'menu') {
      if (event.action === 'duplicate') {
        void duplicate(event.id);
      } else if (event.action === 'delete') {
        const row = rowsRef.current?.find((item) => item.id === event.id);
        setPendingDelete({
          id: event.id,
          title: name(row?.title ?? ''),
          epoch: epochRef.current,
        });
      }
    }
  };
  useSide(side, handleSideEvent);

  const confirmDelete = () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target || target.epoch !== epochRef.current) return;
    void remove(target.id, target.epoch);
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        // Keys of a dialog reach the page around it, and are not for the page.
        const inDialog = (event.target as Element).closest(
          '[role=dialog], [role=alertdialog]'
        );
        if (event.defaultPrevented || inDialog) return;
        const action = formsShortcut(event, isShared);
        if (action === 'new') {
          event.preventDefault();
          void createNew();
        } else if (action === 'search') {
          event.preventDefault();
          focusSide('search');
        }
      }}
    >
      {isShared && (
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(event) => {
            void bringInFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      )}
      <Page className="flex flex-1 flex-col pb-24 md:pb-24">
        <h1 className="sr-only">
          {draft ? name(draft.title) : t('forms.title')}
        </h1>
        {open && saver && draft ? (
          <div className="mx-auto w-full max-w-3xl space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <span
                role="status"
                className="mr-auto text-muted-foreground text-xs"
              >
                {saver.failure !== undefined
                  ? ''
                  : t(
                      saver.isDirty || saver.isBusy
                        ? 'forms.saving'
                        : 'forms.saved'
                    )}
              </span>
              {isShared && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={t('forms.bringIn')}
                  title={t('forms.bringIn')}
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload aria-hidden="true" className="size-4" />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={t('forms.copyForm')}
                title={t('forms.copyForm')}
                onClick={() => void duplicate()}
              >
                <Copy aria-hidden="true" className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={t('forms.deleteForm')}
                title={t('forms.deleteForm')}
                onClick={() => void remove(open.id)}
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setTrying(!trying)}
              >
                {trying ? (
                  <Pencil aria-hidden="true" />
                ) : (
                  <FlaskConical aria-hidden="true" />
                )}
                {t(trying ? 'forms.build' : 'forms.tryOut')}
              </Button>
              <Button size="sm" onClick={() => setAsking(true)}>
                <Send aria-hidden="true" />
                {t('forms.publish')}
              </Button>
            </div>
            {saver.failure !== undefined && (
              <div
                role="alert"
                className="space-y-2 rounded-lg border border-destructive/50 p-3 text-sm"
              >
                <p>
                  <strong>{t('forms.notSaved')}</strong> {reason(saver.failure)}
                </p>
                <div className="flex flex-wrap gap-2">
                  {!isStale && (
                    <Button size="sm" onClick={() => void flush(true)}>
                      {t('app.retry')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={isStale ? 'default' : 'outline'}
                    onClick={() => void rescue()}
                  >
                    {t('forms.rescue')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={again}>
                    {t('forms.discard')}
                  </Button>
                </div>
              </div>
            )}
            {trying ? (
              <TryOutView key={open.id} draft={draft} />
            ) : (
              <Builder
                key={open.id}
                draft={draft}
                problems={problems}
                words={words}
                onChange={(next, gone) => edit(saver, next, gone)}
              />
            )}
          </div>
        ) : id && !unread ? (
          <Loading />
        ) : unread ? (
          <div role="alert" className="m-auto max-w-md space-y-3 text-center">
            <p>{unread}</p>
            <Button variant="outline" onClick={again}>
              {t('app.retry')}
            </Button>
          </div>
        ) : (
          <div className="m-auto w-full max-w-lg">
            <EmptyState
              icon={ClipboardList}
              title={t(list.data?.length === 0 ? 'forms.first' : 'forms.pick')}
              hint={t('forms.here')}
            >
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => void make(newDraft(words))}>
                  <FilePlus2 aria-hidden="true" />
                  {t('forms.new')}
                </Button>
                {isShared && (
                  <Button
                    variant="outline"
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload aria-hidden="true" />
                    {t('forms.bringIn')}
                  </Button>
                )}
              </div>
            </EmptyState>
          </div>
        )}
      </Page>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('forms.needsAccount')}</DialogTitle>
            <DialogDescription>{t('forms.needsAccountHint')}</DialogDescription>
          </DialogHeader>
          {problems.length > 0 && (
            <p className="text-sm">{t('forms.stillMissing')}</p>
          )}
          <DialogFooter>
            <Button onClick={() => setAsking(false)}>
              {t('forms.keepDraft')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next) setPendingDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {formsSideText(language, 'confirmDeleteTitle', {
                name: pendingDelete?.title ?? t('forms.untitled'),
              })}
            </DialogTitle>
            <DialogDescription>
              {formsSideText(language, 'confirmDeleteHint')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>
              {t('app.cancel')}
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              {t('app.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

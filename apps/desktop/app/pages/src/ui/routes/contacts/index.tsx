import type { Source } from '../../../../../src/shared/places/contract';
import { WorkspacePeople } from './workspace';
import { watchDraft } from '../../../../../src/page/draft';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import {
  ChevronLeft,
  Search,
  Trash2,
  UserRound,
  UserRoundPlus,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { focusSide } from '../../app/side';
import { EmptyState } from '../../components/empty-state';
import { Loading } from '../../components/loading';
import { Page, PAGE_X } from '../../components/page';
import { useI18n } from '../../i18n';
import { onChange, onSave } from '../../this-mac';
import {
  addContact,
  bringContactBack,
  changeContact,
  contactsKey,
  contactsQuery,
  readContact,
  removeContact,
} from './calls';
import { ContactForm } from './contact-form';
import { ContactList } from './contact-list';
import { calledOf, type Contact, isBlank, isSomebody } from './draft';
import { NotDone } from './not-done';
import { Person } from './person';
import { useEntryAddress } from '../../app/use-entry-address';
import { useContactsSide } from './use-contacts-side';

const STAYS = 'contact-stays';

/** Keep the local editor unmounted while viewing workspace people. */
export function ContactsView({ source }: {
  source?: Source;
} = {}) {
  return source?.place.is === 'workspace'
    ? <WorkspacePeople key={source.place.word} source={source} />
    : <MacContacts />;
}

function MacContacts() {
  const { t } = useI18n();
  const client = useQueryClient();
  const [typed, setTyped] = useState('');
  const search = typed.trim();
  const results = useQuery({
    ...contactsQuery(search),
    placeholderData: keepPreviousData,
  });
  /** Whether anybody is open. On a narrow window the list and the person take turns. */
  const [isOpen, setOpen] = useState(false);
  const [, draw] = useReducer((count: number) => count + 1, 0);
  const refresh = () => client.invalidateQueries({ queryKey: contactsKey });
  const make = (contact?: Contact) =>
    new Person(
      contact,
      {
        add: (id, fields) =>
          addContact(id, fields).finally(() => void refresh()),
        change: (id, fields) =>
          changeContact(id, fields).finally(() => void refresh()),
      },
      draw
    );
  const [first] = useState(() => make());
  const now = useRef(first);
  /** Those that somebody left while they were still being saved. */
  const left = useRef<Person[]>([]);
  /** Counts what somebody asked to open. Only the last one counts. */
  const asked = useRef(0);
  const name = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const find = useRef<HTMLInputElement>(null);

  const reason = (error: unknown) => {
    const { why, field } =
      error instanceof NotDone ? error : new NotDone('failed');
    if (why !== 'not-allowed') return t(`contacts.why.${why}`);
    return field === 'birthday'
      ? t('birthday.unclear')
      : field === 'phones' ||
          field === 'emails' ||
          field === 'name' ||
          field === 'company'
        ? t(`contacts.why.${field}`)
        : t('contacts.why.other');
  };
  const stays = useRef<Person>(undefined);
  const cannotLeave = (person: Person) => {
    stays.current = person;
    toast.error(
      person.failure
        ? reason(person.failure)
        : t(person.isHeld ? 'contacts.birthdayWaits' : 'contacts.needsName'),
      {
        id: STAYS,
        description: t('contacts.stay'),
        action: {
          label: t('contacts.discard'),
          onClick: () => void discard(person),
        },
      }
    );
  };
  // The message goes as soon as nothing holds that person any more.
  useEffect(() => {
    if (!stays.current?.isDone) return;
    stays.current = undefined;
    toast.dismiss(STAYS);
  });

  /** Shows another one at once. The one before saves itself, and says so if that fails. */
  function show(next: Person, open = true) {
    const before = now.current;
    if (before !== next && !before.isDone) {
      left.current.push(before);
      void before.flush().then((done) => {
        if (done) left.current = left.current.filter((one) => one !== before);
        draw();
      });
    }
    left.current = left.current.filter((one) => one !== next);
    now.current = next;
    setOpen(open);
    draw();
  }
  /** False, with the reason said, when what is open can't be left. */
  function mayLeave() {
    if (now.current.canFinish) return true;
    cannotLeave(now.current);
    return false;
  }
  const isNarrow = () => back.current?.offsetParent != null;

  function openNew() {
    asked.current++;
    if (!mayLeave()) return;
    // Drawn at once: a key pressed before the field has the cursor is lost.
    flushSync(() => show(make()));
    name.current?.focus();
  }
  async function open(id: string) {
    const turn = ++asked.current;
    if (now.current.id === id) return setOpen(true);
    if (!mayLeave()) return;
    try {
      // It may have been left with something that is not saved yet.
      let next = left.current.find((one) => one.id === id);
      if (!next) {
        const current = watchDraft(
          () => now.current,
          () => now.current.revision
        );
        const contact = await readContact(id);
        if (asked.current !== turn || !current()) return;
        if (!contact || contact.deleted_at !== null) {
          toast.error(t('contacts.gone'), {
            description: contact ? t('contacts.inTrash') : undefined,
          });
          return void refresh();
        }
        if (!mayLeave()) return;
        next = make(contact);
      }
      flushSync(() => show(next));
      if (isNarrow()) back.current?.focus();
    } catch (error) {
      if (asked.current === turn) toast.error(reason(error));
    }
  }
  useEntryAddress('contacts', (id) => void open(id));
  function backToList() {
    asked.current++;
    if (!mayLeave()) return;
    const { id } = now.current;
    flushSync(() => show(make(), false));
    // The list was hidden, and draws its rows only once it knows how high it is.
    const look = (turns: number) => {
      const row = document.querySelector<HTMLElement>(
        `[data-contact="${id ?? ''}"]`
      );
      if (row || !id || turns === 0) return (row ?? find.current)?.focus();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) look(turns - 1);
      });
    };
    look(20);
  }
  /** Nothing of it is worth keeping, or it is saved. */
  function close(person: Person) {
    if (now.current !== person) return;
    now.current = make();
    flushSync(() => setOpen(false));
    if (side.isShared) focusSide('search');
    else find.current?.focus();
  }

  /** Saves everybody. The one that can't be saved, or nothing. */
  async function flush(again = false) {
    const all = [now.current, ...left.current];
    const done = await Promise.all(all.map((person) => person.flush(again)));
    return all.find((_, index) => !done[index]);
  }
  useBlocker({
    shouldBlockFn: async () => {
      const stuck = await flush();
      if (stuck) cannotLeave(stuck);
      return stuck !== undefined;
    },
    enableBeforeUnload: () =>
      [now.current, ...left.current].some((person) => !person.isDone),
  });

  /** Something changed, or the app was unlocked. What is typed here stays, and what was refused is sent again. */
  async function look() {
    void refresh();
    await Promise.all([now.current, ...left.current].map(lookAt));
  }
  async function lookAt(person: Person) {
    const isThere = () =>
      now.current === person || left.current.includes(person);
    if (person.id) {
      const contact = await readContact(person.id).catch(() => undefined);
      if (contact === undefined || !isThere()) return;
      if (!contact || contact.deleted_at !== null) {
        if (person.isDone && !person.going) close(person);
        return;
      }
      person.look(contact);
    }
    if (person.going) return;
    await person.again();
    if (now.current !== person && person.isDone)
      left.current = left.current.filter((one) => one !== person);
    draw();
  }
  const latest = useRef({ flush, look });
  latest.current = { flush, look };
  useEffect(() => {
    const ends = [
      onChange(() => void latest.current.look()),
      onSave(async () => (await latest.current.flush(true)) === undefined),
    ];
    // An app that says nothing after a lock: what failed under it is asked for as soon as the page is in front.
    const seen = () => {
      if (document.visibilityState === 'visible') void latest.current.look();
    };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('focus', seen);
    return () => {
      for (const end of ends) end();
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('focus', seen);
    };
  }, []);

  async function discard(person: Person) {
    await person.discard();
    left.current = left.current.filter((one) => one !== person);
    if (!person.id) return close(person);
    draw();
    // It may have been saved after all, or be in the trash.
    if (now.current === person) await look();
  }
  async function remove(person: Person) {
    if (person.going) return;
    // Nobody could bring back a new one that was never saved, so the button says "discard" then.
    if (!person.id && !person.saving) return discard(person);
    person.going = true;
    draw();
    try {
      // Undo brings back what is saved, so the last words have to be.
      if (!(await person.flush())) return void cannotLeave(person);
      const id = person.id;
      if (!id) return close(person);
      const current = watchDraft(
        () => now.current,
        () => person.revision
      );
      await removeContact(id);
      if (current() && person.isDone) close(person);
      void refresh();
      toast(t('contacts.deleted'), {
        description: t('contacts.inTrash'),
        action: {
          label: t('app.undo'),
          onClick: () =>
            void bringContactBack(id).then(refresh, (error) =>
              toast.error(reason(error))
            ),
        },
      });
    } catch (error) {
      toast.error(reason(error));
    } finally {
      person.going = false;
      draw();
    }
  }

  const side = useContactsSide({
    typed,
    setTyped,
    rows: results.data,
    fault: results.isError ? reason(results.error) : undefined,
    isAnswered:
      results.isError ||
      (results.data !== undefined && !results.isPlaceholderData),
    selected: isOpen ? now.current.id : undefined,
    open: (id) => void open(id),
    openNew,
    again: () => void results.refetch(),
  });

  const person = now.current;
  const { draft, failure } = person;
  const stuck = left.current.filter((one) => one.failure);
  const notSaved = stuck.map((one) => (
    <div
      key={one.key}
      role="alert"
      className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/50 p-3 text-sm"
    >
      <p className="mr-auto">
        <strong>{calledOf(one.draft) || t('contacts.new')}:</strong>{' '}
        {one.failure!.why !== 'unknown' && t('contacts.notSaved')}{' '}
        {reason(one.failure)}
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          asked.current++;
          if (mayLeave()) show(one);
        }}
      >
        {t('contacts.show')}
      </Button>
    </div>
  ));
  const rows = results.data;
  const status = failure
    ? ''
    : person.saving || person.isWaiting
      ? t('contacts.saving')
      : person.isHeld
        ? t('contacts.birthdayWaits')
        : !isSomebody(draft) && (person.id || !isBlank(draft))
          ? t('contacts.needsName')
          : person.id
            ? t('contacts.saved')
            : '';
  const nobody = rows?.length === 0 && !search && !results.isPlaceholderData;
  return (
    <div className="flex h-full min-h-0" onKeyDown={side.onKeyDown}>
      <aside
        aria-label={t('contacts.title')}
        className={
          side.isShared
            ? 'hidden'
            : `${isOpen ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col md:w-72 md:border-r`
        }
      >
        <header
          data-page=""
          className={`flex items-center gap-2 pt-4 pb-2 md:pt-6 ${PAGE_X}`}
        >
          <h1 className="mr-auto font-semibold text-lg">
            {t('contacts.title')}
          </h1>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t('contacts.new')}
            title={t('contacts.new')}
            onClick={openNew}
          >
            <UserRoundPlus aria-hidden="true" />
          </Button>
        </header>
        <div className={`relative pb-2 ${PAGE_X}`}>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 left-7 size-4 text-muted-foreground md:left-9"
          />
          <Input
            ref={find}
            type="search"
            className="pl-9"
            maxLength={200}
            aria-label={t('contacts.search')}
            placeholder={t('app.find')}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        {/* On a narrow window the other side is hidden while the list is there. */}
        {notSaved.length > 0 && (
          <div className={`pt-2 md:hidden ${PAGE_X}`}>{notSaved}</div>
        )}
        {results.isError && (
          <div role="alert" className="space-y-2 p-4 text-sm">
            <p>{reason(results.error)}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void results.refetch()}
            >
              {t('app.retry')}
            </Button>
          </div>
        )}
        {/* The list from before stays below an error. */}
        {!rows ? (
          !results.isError && <Loading className="p-4" />
        ) : rows.length ? (
          <ContactList
            rows={rows}
            current={isOpen ? person.id : undefined}
            searching={Boolean(search)}
            onOpen={(id) => void open(id)}
          />
        ) : (
          <p role="status" className="p-4 text-muted-foreground text-sm">
            {t(search ? 'contacts.noMatch' : 'contacts.none')}
          </p>
        )}
      </aside>
      <section
        data-keeps-scroll=""
        aria-label={
          isOpen ? calledOf(draft) || t('contacts.new') : t('contacts.title')
        }
        className={`${isOpen || side.isShared ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col overflow-y-auto`}
      >
        <Page className="flex flex-1 flex-col pb-24 md:pb-24">
          {notSaved}
          {isOpen ? (
            <>
              <div className="flex min-h-9 items-center gap-1">
                {!side.isShared && (
                  <Button
                    ref={back}
                    size="sm"
                    variant="ghost"
                    className="-ml-2 md:hidden"
                    onClick={backToList}
                  >
                    <ChevronLeft aria-hidden="true" />
                    {t('contacts.back')}
                  </Button>
                )}
                <span
                  role="status"
                  className="mr-auto text-muted-foreground text-xs"
                >
                  {status}
                </span>
                {(person.id || !isBlank(draft)) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    disabled={person.going}
                    aria-label={t(
                      person.id ? 'app.delete' : 'contacts.discard'
                    )}
                    title={t(person.id ? 'app.delete' : 'contacts.discard')}
                    onClick={() => void remove(person)}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                )}
              </div>
              <div className="mx-auto w-full max-w-3xl">
                {failure && (
                  <div
                    role="alert"
                    className="mb-4 space-y-2 rounded-lg border border-destructive/50 p-3 text-sm"
                  >
                    <p>
                      {failure.why !== 'unknown' && (
                        <strong>{t('contacts.notSaved')} </strong>
                      )}
                      {reason(failure)}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void person.flush(true)}>
                        {t('app.retry')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void discard(person)}
                      >
                        {t('contacts.discard')}
                      </Button>
                    </div>
                  </div>
                )}
                <ContactForm
                  key={person.key}
                  draft={draft}
                  name={name}
                  birthdays={person.birthdays}
                  onEdit={(change) => person.edit(change)}
                />
              </div>
            </>
          ) : (
            <div className="m-auto w-full max-w-lg">
              <EmptyState
                icon={UserRound}
                title={t(nobody ? 'contacts.first' : 'contacts.choose')}
                hint={t(nobody ? 'contacts.firstHint' : 'contacts.here')}
              >
                <Button onClick={openNew}>
                  <UserRoundPlus aria-hidden="true" />
                  {t('contacts.new')}
                </Button>
              </EmptyState>
            </div>
          )}
        </Page>
      </section>
    </div>
  );
}

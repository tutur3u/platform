import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { useHotkey } from '@tanstack/react-hotkeys';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { Search, SquarePen, X } from '@tuturuuu/icons/lucide';
import {
  type KeyboardEvent,
  type ReactNode,
  useDeferredValue,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ColumnProps } from '../../app/pages';
import { usePlace } from '../../app/place';
import {
  RailTip,
  rowColumns,
  rowGrid,
  rowInteractive,
} from '../../components/sidebar-parts';
import { useI18n } from '../../i18n';
import { ChatActions } from './actions';
import { chatsQuery, runningQuery } from './calls';
import { drafts } from './drafts';
import { groupsOf, type Row } from './groups';
import { chatAt, placeOfChat } from './place';
import type { Chat } from './types';
import { ReadFailure } from './read-failure';
import './chat.css';

const MARKS = { busy: 'chat-ring', new: 'chat-dot' } as const;

/** The words that were looked for, where the title has them. */
function Found({ text, words }: { text: string; words: string }) {
  const at = words ? text.toLowerCase().indexOf(words.toLowerCase()) : -1;
  // Some letters change their length in small letters. Then nothing is marked.
  if (at < 0 || text.toLowerCase().length !== text.length) return text;
  const end = at + words.length;
  return (
    <>
      {text.slice(0, at)}
      <b className="font-bold">{text.slice(at, end)}</b>
      {text.slice(end)}
    </>
  );
}

function ChatRow({
  row: { id, text, end },
  chat,
  isOpen,
  words,
  onOpened,
  onGone,
}: {
  row: Row;
  chat: Chat;
  isOpen: boolean;
  words: string;
  onOpened: () => void;
  onGone: () => void;
}) {
  // A thousand menus would be slow, so a row gets its own once somebody comes near.
  const [isNear, setNear] = useState(false);
  const near = () => setNear(true);
  return (
    <li
      className="chat-row group"
      data-open={isOpen || undefined}
      onPointerEnter={near}
      onFocus={near}
    >
      <a
        href={`#${placeOfChat(id)}`}
        aria-current={isOpen ? 'page' : undefined}
        onClick={onOpened}
        title={text}
        className={isOpen || end.mark === 'new' ? 'font-semibold' : undefined}
      >
        <span className="min-w-0 flex-1 truncate">
          <Found text={text} words={words} />
        </span>
        <span className="chat-row-end" title={end.said}>
          {end.mark ? (
            <span
              className={MARKS[end.mark]}
              role="img"
              aria-label={end.said}
            />
          ) : (
            <>
              <span aria-hidden="true">{end.shown}</span>
              <span className="sr-only">{end.said}</span>
            </>
          )}
        </span>
      </a>
      {isNear && (
        <ChatActions chat={chat} onGone={onGone} className="chat-row-more" />
      )}
    </li>
  );
}

/** Up, Down, Home and End move through the chats. */
function moveIn(event: KeyboardEvent<HTMLElement>) {
  if (!(event.target instanceof HTMLAnchorElement)) return;
  const rows = [
    ...event.currentTarget.querySelectorAll<HTMLAnchorElement>('.chat-row > a'),
  ].filter((row) => row.checkVisibility());
  const at = rows.indexOf(event.target);
  const next = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: rows.length - 1,
  }[event.key];
  if (at < 0 || next === undefined) return;
  event.preventDefault();
  rows[next]?.focus();
}

/** The chats, in the column beside the one that is open. */
export function ChatColumn(props: ColumnProps) {
  const person = useSyncExternalStore(
    drafts.subscribe,
    drafts.person,
    drafts.person
  );
  return <AccountColumn key={person} {...props} />;
}

function AccountColumn({ compact, onOpened }: ColumnProps) {
  const { t, language } = useI18n();
  const { history } = useRouter();
  const open = chatAt(usePlace());
  const field = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const chats = useQuery({
    ...chatsQuery(search),
    placeholderData: (before) => before,
  });
  // Asking what is written doesn't start Lumen, so it comes after the list.
  const running = useQuery({ ...runningQuery, enabled: chats.isSuccess });
  useHotkey('Mod+F', () => field.current?.select(), { ignoreInputs: false });
  const all = new Map(chats.data?.map((chat) => [chat.id, chat]));
  const groups = groupsOf(chats.data ?? [], {
    states: new Map(running.data?.map(({ chat, state }) => [chat, state])),
    open,
    now: Date.now(),
    isSearch: Boolean(search),
    t,
    language,
  });
  const drawn = (rows: Row[]): ReactNode => (
    <ul>
      {rows.map((row) => (
        <ChatRow
          key={row.id}
          row={row}
          chat={all.get(row.id)!}
          isOpen={row.id === open}
          words={search}
          onOpened={onOpened}
          onGone={() => {
            if (row.id === open) history.replace(placeOfChat());
          }}
        />
      ))}
    </ul>
  );
  if (compact)
    return (
      <nav aria-label={t('chat.app.list')}>
        <RailTip compact label={t('chat.app.new')}>
          <a
            href={`#${placeOfChat()}`}
            aria-label={t('chat.app.new')}
            onClick={onOpened}
            className={`${rowGrid} ${rowColumns(true)} ${rowInteractive}`}
          >
            <SquarePen
              className="size-4 justify-self-center"
              aria-hidden="true"
            />
          </a>
        </RailTip>
      </nav>
    );
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the keys move between the links inside it
    <nav
      aria-label={t('chat.app.list')}
      className="chat-list"
      onKeyDown={moveIn}
    >
      <a
        href={`#${placeOfChat()}`}
        aria-current={open ? undefined : 'page'}
        onClick={onOpened}
        className="chat-line"
        data-open={!open || undefined}
      >
        <SquarePen aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{t('chat.app.new')}</span>
        <kbd aria-hidden="true">⌘N</kbd>
      </a>
      <label className="chat-line">
        <Search aria-hidden="true" />
        <input
          ref={field}
          type="search"
          maxLength={120}
          value={q}
          onChange={(event) => setQ(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            if (q) setQ('');
            else event.currentTarget.blur();
          }}
          aria-label={t('chat.app.find')}
          placeholder={t('chat.app.find')}
        />
        {q ? (
          <button
            type="button"
            aria-label={t('chat.app.clearFind')}
            onClick={() => {
              setQ('');
              field.current?.focus();
            }}
          >
            <X aria-hidden="true" />
          </button>
        ) : (
          <kbd aria-hidden="true">⌘F</kbd>
        )}
      </label>
      <p className="px-2.5 py-2 text-muted-foreground text-sm">
        {t('chat.app.shared')}
      </p>
      {chats.error && (
        <div className="px-2.5 py-2">
          <ReadFailure
            error={chats.error}
            isBusy={chats.isFetching}
            again={() => void chats.refetch()}
          />
        </div>
      )}
      <p
        role="status"
        className="px-2.5 text-muted-foreground text-sm not-empty:py-2"
      >
        {!chats.error && chats.data && !chats.data.length
          ? t(search ? 'chat.app.notFound' : 'chat.app.none')
          : ''}
      </p>
      {groups.map(({ id, text, rows }) => {
        if (id !== 'archived')
          return (
            <section key={id} aria-label={text}>
              {text && <h3>{text}</h3>}
              {drawn(rows)}
            </section>
          );
        return (
          <Disclosure key={id} open={rows.some((row) => row.id === open)}>
            <DisclosureTitle>
              {text} ({rows.length})
            </DisclosureTitle>
            {drawn(rows)}
          </Disclosure>
        );
      })}
    </nav>
  );
}

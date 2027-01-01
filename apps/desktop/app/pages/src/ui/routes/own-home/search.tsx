import {
  CalendarDays,
  CircleCheck,
  List,
  Search as SearchIcon,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  clock,
  daysBetween,
  fromIso,
  hasDueTime,
  shortDate,
} from '../../../../../src/page/dates';
import { textFor } from '../../../../../src/page/text';
import type { HomeFound, HomeState } from '../../../../../src/shared/home';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { call, onChange } from '../../this-mac';
import { useOpen, type Way } from './home-api';
import { Quiet, Row } from './section';

/** While somebody still types, nothing is asked. */
const WAIT_MS = 150;
/** The search gives no more than this. */
const MOST_FOUND = 50;

const icons = { list: List, task: CircleCheck, event: CalendarDays } as const;
type Results = { typed: string; rows: HomeFound[] | null };

/** When an event starts, or when an open task is due. */
export function dateOf(
  { kind, at, completed }: HomeFound,
  now: Date,
  language: 'en' | 'vi'
): string {
  if (at === null || completed !== null) return '';
  const day = typeof at === 'string' ? fromIso(at) : new Date(at);
  const text =
    daysBetween(now, day) === 0
      ? textFor(language).today
      : shortDate(day, language, now);
  const hasTime =
    typeof at === 'number' && (kind === 'event' || hasDueTime(at));
  return hasTime ? `${text}, ${clock(day)}` : text;
}

/** What the search of an account looks through, and what it could not see. */
export function searchedIn({ here, agenda, isPart }: HomeState): MessageKey[] {
  if (here) return [];
  // Of a calendar that is closed to this person, nothing can be found.
  const isWithEvents = agenda.status === 'known' || agenda.status === 'loading';
  return [
    ...(agenda.status === 'failed'
      ? (['ownHome.eventsNotLoaded'] as const)
      : []),
    ...(isPart ? (['ownHome.findPart'] as const) : []),
    isWithEvents ? 'ownHome.findWhere' : 'ownHome.findTasks',
  ];
}

/** What stands below the name: what a subtask belongs to, and the text that matches. */
export function belowName(
  { partOf, line }: Pick<HomeFound, 'partOf' | 'line'>,
  language: 'en' | 'vi'
): string {
  return [partOf && textFor(language).partOf(partOf), line]
    .filter(Boolean)
    .join(' · ');
}

/** Finds what this Mac or the account has. The cards make room for it. */
export function HomeSearch({
  state,
  session,
  now,
  isBehind,
  children,
}: {
  /** A task was not added. That must be seen, and not the results. */
  isBehind: boolean;
  state: HomeState;
  session: string;
  now: Date;
  /** What stands below while nothing is searched for. It stays as it is. */
  children: ReactNode;
}) {
  const { here } = state;
  const { t, language } = useI18n();
  const words = textFor(language);
  const open = useOpen();
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  /** Somebody pressed Enter before the results came. */
  const wanted = useRef('');
  const typed = text.trim();
  const go = ({ kind, id }: HomeFound) =>
    open({ what: kind, key: id } satisfies Way);
  const goRef = useRef(go);
  useLayoutEffect(() => {
    goRef.current = go;
  });
  const isHere = !!here;
  useEffect(() => {
    if (!typed) {
      wanted.current = '';
      setResults(null);
      return;
    }
    let isLast = true;
    const ask = async () => {
      const answer = await call('home.find', { session, typed });
      if (!isLast) return;
      // Null: another search has begun, and its answer is on the way.
      if (answer.ok && !answer.value) return;
      const rows = answer.ok ? (answer.value as HomeFound[]) : null;
      setResults({ typed, rows });
      const isWanted = wanted.current === typed;
      wanted.current = '';
      if (isWanted && rows?.[0]) goRef.current(rows[0]);
    };
    const timer = setTimeout(() => void ask(), WAIT_MS);
    // An entry may have changed since.
    const stop = onChange(() => void ask());
    return () => {
      isLast = false;
      clearTimeout(timer);
      stop();
    };
  }, [typed, session]);
  const clear = () => {
    setText('');
    field.current?.focus();
  };
  // What is on the page stays until there is an answer to show.
  const isOn = typed !== '' && results !== null && !isBehind;
  const rows = results?.rows ?? [];
  const said = !results
    ? ''
    : results.rows === null
      ? words.findFailed
      : rows.length === 0
        ? words.foundNothing
        : rows.length < MOST_FOUND
          ? words.foundCount(rows.length)
          : words.more(MOST_FOUND);
  const label = isHere ? words.find : t('ownHome.find');
  return (
    <>
      <search className="relative block">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
        />
        <Input
          ref={field}
          className="px-9"
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          placeholder={label}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape') setText('');
            if (event.key !== 'Enter' || !typed) return;
            event.preventDefault();
            const first = results?.typed === typed && results.rows?.[0];
            if (first) go(first);
            else wanted.current = typed;
          }}
        />
        {text !== '' && (
          <Button
            size="icon"
            variant="ghost"
            className="absolute top-0.5 right-0.5 size-8"
            aria-label={words.findClear}
            title={words.findClear}
            onClick={clear}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </search>
      <section
        aria-label={words.findResults}
        hidden={!isOn}
        className="space-y-2"
      >
        <p role="status" className="text-muted-foreground text-sm">
          {isOn ? said : ''}
        </p>
        {isOn &&
          searchedIn(state).map((key) => <Quiet key={key}>{t(key)}</Quiet>)}
        {isOn && rows.length > 0 && (
          <ul className="-mx-2">
            {rows.map((one) => {
              const Icon = icons[one.kind];
              const isDone = one.completed !== null;
              const below = belowName(one, language);
              const list = here?.lists.find(({ id }) => id === one.list)?.name;
              const facts = [
                list,
                isDone ? words.done : dateOf(one, now, language),
              ].filter(Boolean);
              return (
                <Row key={one.id} onOpen={() => go(one)}>
                  <Icon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="sr-only">{words[one.kind]}: </span>
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="block" dir="auto">
                      {one.name || words.noTitle}
                    </span>
                    {below && (
                      <span
                        className="block text-muted-foreground text-xs"
                        dir="auto"
                      >
                        {below}
                      </span>
                    )}
                  </span>
                  {facts.length > 0 && (
                    <span className="max-w-1/2 text-right text-muted-foreground text-xs tabular-nums">
                      {facts.join(' · ')}
                    </span>
                  )}
                </Row>
              );
            })}
          </ul>
        )}
      </section>
      <div hidden={isOn}>{children}</div>
    </>
  );
}

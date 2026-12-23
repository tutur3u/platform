import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, BookOpen, BookOpenCheck, Brain, Building2, ChevronRight, CircleCheck, CircleStop, CircleX, EyeOff, History, Hourglass, Link2, ListChecks, ListTodo, type LucideIcon,
  MessageCircleQuestionMark, MessagesSquare, PencilLine, Search, SearchCheck, SearchX, UserRound } from '@tuturuuu/icons/lucide';
import { type ReactNode, useEffect, useState } from 'react';
import type { PlaceCount } from '../../chat/types';
import { plainLines } from '../../domain/plain-text';
import { useI18n } from '../i18n';
import type { RowState, StepIcon, StepRow } from '../lib/step-rows';
import { WORTH_SAYING } from '../lib/step-rows';
import { useModelName } from '../model-choice-api';
import { collectionsQuery } from '../queries';
import { moves } from './chat-motion';
import { isRuntime } from './load-anyway';
import './step-rows.css';

/** The picture of each step, and another one for when it is over, where there is one. */
const ICONS: Record<StepIcon, readonly [LucideIcon, LucideIcon?]> = {
  question: [MessageCircleQuestionMark], search: [Search, SearchCheck], read: [BookOpen, BookOpenCheck], plan: [ListTodo, ListChecks],
  wait: [Hourglass, CircleCheck], think: [Brain], write: [PencilLine], check: [BadgeCheck],
  words: [SearchX], links: [Link2], left: [EyeOff], facts: [EyeOff], belongs: [Building2], history: [History], shortened: [History],
  recall: [Brain], profile: [UserRound], memories: [Brain], chats: [MessagesSquare],
};
const iconOf = (icon: StepIcon, state: RowState) =>
  state === 'failed' ? CircleX : state === 'stopped' ? CircleStop : (state === 'done' ? ICONS[icon][1] : undefined) ?? ICONS[icon][0];

/** Collections named beside the records that were found. The rest is counted together. */
const PLACES = 2;

export interface Who { provider: string; model: string }

export function StepMark({ icon, state }: { icon: StepIcon; state: RowState }) {
  const Icon = iconOf(icon, state);
  // Drawn anew when it changes, so the new one comes in.
  return <span key={`${icon} ${state}`} className="step-mark" data-icon={icon} data-state={state} aria-hidden="true"><Icon /></span>;
}

/** A time as it is said beside a step: with one digit, which also keeps its width while it runs. */
export function useStepTime() {
  const { t, language } = useI18n();
  return (ms: number, digits = ms < 99_950 ? 1 : 0) =>
    t('activity.s', { n: (ms / 1000).toLocaleString(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }) });
}

/** What a row says. */
export function useStepWords({ provider, model }: Who) {
  const { t, language } = useI18n();
  const nameOf = useModelName();
  const count = new Intl.NumberFormat(language);
  return ({ text, n }: Pick<StepRow, 'text' | 'n'>) =>
    t(text, { n: count.format(n ?? 0), model: nameOf({ provider, model, place: isRuntime(provider) ? undefined : 'cloud' }) });
}

/** How long the running step has taken so far. Where nothing moves, it counts whole seconds. */
export function Ticking({ since }: { since: number }) {
  const time = useStepTime();
  const [now, setNow] = useState(() => performance.now());
  const still = !moves();
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), still ? 1_000 : 100);
    return () => clearInterval(timer);
  }, [still]);
  const ms = Math.max(0, now - since);
  return <>{still ? time(Math.floor(ms / 1000) * 1000, 0) : time(ms)}</>;
}

/** Where the records are that were found. */
function Places({ places }: { places: readonly PlaceCount[] }) {
  const { t, language, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const count = new Intl.NumberFormat(language);
  const known = places.flatMap(({ id, count: n }) => {
    const collection = collections?.find((item) => item.id === id);
    return collection ? [{ name: collectionName(collection), n }] : [];
  }).slice(0, PLACES);
  if (!known.length) return null;
  const more = places.reduce((sum, { count: n }) => sum + n, 0) - known.reduce((sum, { n }) => sum + n, 0);
  return [...known.map(({ name, n }) => t('step.place', { n: count.format(n), place: name })), ...(more ? [t('step.elsewhere', { n: count.format(more) })] : [])].join(', ');
}

/** The newest words of the thinking, on one line. The start runs out of view on the left. */
function Tail({ text }: { text: string }) {
  const words = plainLines(text.slice(-400)).join(' ').slice(-160).replace(/^\S*\s/, '').trim();
  return words ? <span className="step-tail" aria-hidden="true"><span>{words}</span></span> : null;
}

/** `thoughts` stands under the row of the thinking, folded away, and `latest` is its end while it grows. */
export function StepRows({ rows, who, live, latest, thoughts }: { rows: readonly StepRow[]; who: Who; live?: boolean; latest?: string; thoughts?: ReactNode }) {
  const { t } = useI18n();
  const words = useStepWords(who);
  const time = useStepTime();
  const line = (row: StepRow) => (
    <>
      <StepMark icon={row.icon} state={row.state} />
      <span className="step-text">{words(row)}{row.state === 'waiting' && <span className="sr-only"> · {t('step.notYet')}</span>}</span>
      {row.places && <span className="step-more"><Places places={row.places} /></span>}
      {row.icon === 'think' && row.state === 'running' && latest && moves() && <Tail text={latest} />}
      <span className="step-time">
        {row.state === 'stopped' || row.state === 'failed' ? `${t(row.state === 'failed' ? 'step.failed' : 'step.stopped')}${row.ms === undefined ? '' : ` · ${time(row.ms)}`}`
          : row.since !== undefined ? <Ticking since={row.since} /> : (row.ms ?? 0) >= WORTH_SAYING ? time(row.ms!) : null}
      </span>
    </>
  );
  return (
    <ol className="step-rows" data-live={live || undefined}>
      {rows.map((row, index) => (
        <li key={index} data-state={row.state} data-note={row.note}>
          {row.icon === 'think' && thoughts
            ? <Fold className="step-fold" head={line(row)}>{thoughts}</Fold>
            : <div className="step-line">{line(row)}</div>}
        </li>
      ))}
    </ol>
  );
}

/** Something that opens on a press. What is in it is only drawn then. */
export function Fold({ head, className = 'chat-activity', initiallyOpen = false, onOpen, children }: { head: ReactNode; className?: string; initiallyOpen?: boolean; onOpen?: (open: boolean) => void; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details className={className} open={open} onToggle={(event) => { setOpen(event.currentTarget.open); onOpen?.(event.currentTarget.open); }}>
      <summary className={className === 'step-fold' ? 'step-line' : undefined}>{head}<ChevronRight aria-hidden="true" className="chat-activity-arrow" /></summary>
      {open && children}
    </details>
  );
}

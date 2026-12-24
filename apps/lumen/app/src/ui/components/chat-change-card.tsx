import { useNavigate } from '@tanstack/react-router';
import { ArrowRight, Check, CircleHelp, Pencil, Undo2, UserRound } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type MouseEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeItem, ChangeNote } from '../../chat-changes/types';
import type { ChatTurn } from '../../chat/types';
import { ApiError } from '../api';
import { type PressBody, useTurnChanges } from '../chat-changes-api';
import { useI18n } from '../i18n';
import { useSettingsNavigation } from '../settings-navigation';
import { type ChangeWords, useChangeWords } from './chat-change-words';
import { useDates } from './date-text';
import { PlanCard, usePlanTitle } from './plan-card';
import { addedIn, UndoKept } from './undo-kept';
import './chat-change-card.css';

type Changes = ReturnType<typeof useTurnChanges>;
type Action = Parameters<Changes['act']['mutate']>[0]['action'];
interface Shown { words: ChangeWords; busy: boolean; error: (item: ChangeItem) => unknown; onAct: (item: ChangeItem, action: Action, body?: PressBody) => void }
/** For this long after the cards changed, a click was meant for what stood there before. */
const SETTLE_MS = 500;
/** How many people of one name are offered at once. One more press shows the rest. */
const FIRST = 6;

/** What a message could change in the records, with Save, and what was saved from it, with Undo, under its answer. */
export function ChatChanges({ turn, threadId, fresh }: { turn: Pick<ChatTurn, 'id' | 'createdAt' | 'priorReceipts'>; threadId: string; fresh: boolean }) {
  const { t } = useI18n();
  const earlier = turn.priorReceipts?.map(({ id }) => id) ?? [];
  const { items, plans, note, act, all, plan } = useTurnChanges(threadId, [turn.id, ...earlier], turn.createdAt);
  const own = items.filter((item) => !earlier.includes(item.turnId));
  const before = items.filter((item) => earlier.includes(item.turnId));
  const words = useChangeWords();
  const planTitle = usePlanTitle();
  const cards = [...items, ...plans];
  const area = useRef<HTMLElement>(null);
  const pressed = useRef<string | null>(null);
  const busy = act.isPending || all.isPending || plan.isPending;
  const versions = useRef<Map<string, string>>(new Map());
  const moved = useRef(0);
  const seen = cards.map(({ id, status, updatedAt }) => `${id} ${status} ${updatedAt}`).join();
  // A card gets the focus itself, never one of its buttons: a second Enter must not press what came in the place of the first.
  const focusCard = (id: string | undefined) => (area.current?.querySelector<HTMLElement>(`[data-change-item="${id}"]`) ?? area.current)?.focus({ preventScroll: true });
  // Also when another window changed the card whose button has the focus.
  useLayoutEffect(() => {
    const before = versions.current;
    versions.current = new Map(cards.map(({ id, status, updatedAt }) => [id, `${status} ${updatedAt}`]));
    moved.current = performance.now();
    const active = document.activeElement;
    if (!active || active === area.current || !area.current?.contains(active)) return;
    const id = active.closest('[data-change-item]')?.getAttribute('data-change-item') ?? undefined;
    if (!id || before.get(id) !== versions.current.get(id)) focusCard(id);
  }, [seen]);
  useEffect(() => {
    if (pressed.current === null || busy) return;
    const place = pressed.current;
    pressed.current = null;
    if (document.activeElement === document.body || area.current?.contains(document.activeElement)) focusCard(place);
  });
  // The second click of a double click, and one that comes just when the cards moved, would press something nobody looked at.
  const onlyMeant = (event: MouseEvent) => {
    if (event.detail > 1 || (event.detail === 1 && performance.now() - moved.current < SETTLE_MS)) { event.preventDefault(); event.stopPropagation(); }
  };
  if (!cards.length && !note) return fresh ? <p role="status" className="sr-only" /> : null;
  const shown: Shown = { words, busy, error: (item) => act.isError && act.variables.item.id === item.id ? act.error : null,
    onAct: (item, action, body) => { all.reset(); plan.reset(); pressed.current = item.id; act.mutate({ item, action, body }); } };
  // What only needs a yes stands together. A question of its own keeps its own card.
  const plain = own.filter((item) => item.status === 'open' && !item.ask && !item.days && !item.stale);
  const together = plain.length > 1 ? plain : [];
  // The answer was written before the card, by a model that cannot save. Whatever it says about that, this line says how it is.
  const ownPlans = plans.filter((each) => !earlier.includes(each.turnId));
  const offered = own.some((item) => item.status === 'open' && !item.stale) || ownPlans.some(({ status }) => status === 'open');
  const pressAll = (action: 'apply' | 'skip') => { act.reset(); plan.reset(); pressed.current = together[0]!.id; all.mutate({ turnId: turn.id, action, items: together }); };
  const planCards = (entries: typeof plans) => entries.map((each) => <PlanCard key={each.id} plan={each} busy={busy} error={plan.isError && plan.variables.plan.id === each.id ? plan.error : null}
    onAct={(action, steps, keep) => { act.reset(); all.reset(); pressed.current = each.id; plan.mutate({ plan: each, action, steps, keep }); }} />);
  const list = (entries: ChangeItem[]) => entries.length > 0 && <ul className="change-list">{entries.map((item) => <li key={item.id}><ChangeCard item={item} {...shown} /></li>)}</ul>;
  // Only what comes while the person is here is read out, never a whole chat that was opened.
  const spoken = fresh ? own.filter(({ status }) => status === 'open' || status === 'accepted').map((item) => `${t(item.status === 'open' ? 'chatChange.ask' : 'chatChange.saved')} ${words.all(item)}`).concat(ownPlans.filter(({ status }) => status === 'open' || status === 'accepted').map(planTitle)).join('. ') : '';
  return (
    <section ref={area} tabIndex={-1} onClickCapture={onlyMeant} aria-label={t('chatChange.title')} className="change-area" data-chat-changes="">
      <p role="status" className="sr-only">{spoken}</p>
      {offered && <p className="change-small">{t('chatChange.press')}</p>}
      {together.length > 0 && <Together items={together} {...shown} problem={all.isError ? all.error : null} onAll={pressAll} />}
      {planCards(ownPlans)}
      {list(own.filter((item) => !together.includes(item)))}
      {note && !(offered && note === 'claim') && <Note note={note} />}
      {before.length + plans.length - ownPlans.length > 0 && <><p className="change-small">{t('chatChange.earlier')}</p>{planCards(plans.filter((each) => !ownPlans.includes(each)))}{list(before)}</>}
    </section>
  );
}

function Note({ note }: { note: ChangeNote }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  return (
    <p className="change-note" role="note">
      {note === 'self' ? <UserRound aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}
      <span>{t(`chatChange.note.${note}`)}</span>
      {note === 'self' && <Button type="button" size="sm" variant="ghost" onClick={() => void navigate({ to: '/profile' })}>{t('chatChange.note.profile')}</Button>}
      {note === 'limit' && <Button type="button" size="sm" variant="ghost" onClick={() => settings.open('autopilot')}>{t('chatChange.note.limitOpen')}</Button>}
    </p>
  );
}

/** The change in one line: whose, which field, the value it replaces and the new one. */
function Lines({ item, words, children }: { item: ChangeItem; words: ChangeWords; children?: ReactNode }) {
  const { t } = useI18n();
  const lines = words.lines(item);
  const [first] = item.ops;
  return (
    <div className="change-lines">
      {lines.length ? lines.map((line) => (
        <p key={line.key}>
          {line.name && <strong>{line.name}</strong>}{line.label && <span className="change-label">{line.label}</span>}
          {line.before && <><span className="sr-only">{t('chatChange.before')}</span><span className="change-old">{line.before}</span><ArrowRight aria-hidden="true" /><span className="sr-only">{t('chatChange.after')}</span></>}
          <span>{line.after}</span>{line.small && <span className="change-label">{line.small}</span>}
        </p>
      )) : <p><strong>{first?.op === 'set' ? words.named(item, first.recordId) : ''}</strong></p>}
      {children}
    </div>
  );
}

const Reason = ({ item }: { item: ChangeItem }) => {
  const { t } = useI18n();
  const said = item.stale ? 'chatChange.stale' as const : item.reason && `chatChange.reason.${item.reason}` as const;
  return <>{said && <p className="change-small">{t(said)}</p>}{item.repeats && <p className="change-small">{t('chatChange.repeats')}</p>}</>;
};
const Problem = ({ error, stale }: { error: unknown; stale?: boolean }) => {
  const { t, errorMessage } = useI18n();
  if (!error) return null;
  // The card has a line of its own when something it needs is gone. Otherwise it is only another one than was on screen.
  const changed = !stale && error instanceof ApiError && error.code === 'learning_stale';
  return <p role="alert" className="change-problem">{changed ? t('chatChange.changed') : errorMessage(error)}</p>;
};
const Row = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => <div className="change-row">{icon}<div className="change-text">{children}</div></div>;

/** Save and Not now for one change. `first` is the main button of its card. */
function Choice({ item, first, words, busy, onAct }: { item: ChangeItem; first: boolean } & Pick<Shown, 'words' | 'busy' | 'onAct'>) {
  const { t } = useI18n();
  const what = words.all(item);
  return (
    <div className="change-buttons">
      {!item.ask && !item.days && !item.stale && <Button type="button" size="sm" variant={first ? 'default' : 'outline'} disabled={busy} aria-label={t('chatChange.saveLabel', { what })} onClick={() => onAct(item, 'apply')}>{t('chatChange.save')}</Button>}
      <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={t('chatChange.laterLabel', { what })} onClick={() => onAct(item, 'skip')}>{t('chatChange.later')}</Button>
    </div>
  );
}

/** Several changes of one message: each with its own buttons, and one press for all of them. */
function Together({ items, words, busy, error, onAct, problem, onAll }: { items: ChangeItem[]; problem: unknown; onAll: (action: 'apply' | 'skip') => void } & Shown) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="change-card" data-state="open" role="group" aria-labelledby={id}>
      <div className="change-head">
        <Row icon={<Pencil aria-hidden="true" />}><p id={id} className="change-ask">{t('chatChange.askAll', { count: items.length })}</p></Row>
        <div className="change-buttons">
          <Button type="button" size="sm" disabled={busy} onClick={() => onAll('apply')}>{t('chatChange.saveAll')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={t('chatChange.laterAll')} onClick={() => onAll('skip')}>{t('chatChange.later')}</Button>
        </div>
        <Problem error={problem} />
      </div>
      <ul className="change-each">
        {items.map((item) => (
          <li key={item.id} tabIndex={-1} data-change-item={item.id}>
            <div className="change-text"><Lines item={item} words={words} /><Reason item={item} /></div>
            <Choice item={item} first={false} words={words} busy={busy} onAct={onAct} />
            <Problem error={error(item)} stale={item.stale} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One button for each record a name can mean. No two of them read the same, or the card says that Lumen cannot tell them apart. */
function Options({ item, ask, words, busy, onPick }: { item: ChangeItem; ask: NonNullable<ChangeItem['ask']>; onPick: (id: string) => void } & Pick<Shown, 'words' | 'busy'>) {
  const { t } = useI18n();
  const dates = useDates();
  const [every, setEvery] = useState(false);
  const title = (id: string) => item.records[id]?.title || t('records.untitled');
  const dataset = (id: string) => words.dataset(item.records[id]?.collectionId);
  const plain = ask.options.filter((id) => item.records[id]).map((id) => ({ id, name: title(id), hint: item.hints[id] || dataset(id), old: words.replaced(item, id) }));
  const twice = (all: typeof plain) => { const seen = all.map(({ name, hint, old }) => JSON.stringify([name, hint, old])); return seen.map((each) => seen.indexOf(each) !== seen.lastIndexOf(each)); };
  const doubled = twice(plain);
  const options = plain.map((each, index) => !doubled[index] ? each
    : { ...each, hint: [...new Set([each.hint, dataset(each.id), t('chatChange.addedOn', { date: dates.exact(item.added[each.id]!, 'seconds') })])].join(' · ') });
  const others = (ask.others ?? []).filter((id) => item.records[id]);
  return (
    <div className="change-options">
      {options.slice(0, every ? undefined : FIRST).map(({ id, name, hint, old }) => (
        <Button key={id} type="button" size="sm" variant="outline" className="change-option" disabled={busy} onClick={() => onPick(id)}>
          <span>{t('chatChange.saveFor', { name })}</span><span className="change-label">{hint}</span>
          {old && <span className="change-label change-replaces">{t('chatChange.replaces', { old })}</span>}
        </Button>
      ))}
      {options.length > FIRST && <Button type="button" size="sm" variant="ghost" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? t('chatChange.fewerNames') : t('chatChange.moreNames', { count: options.length - FIRST })}</Button>}
      {twice(options).includes(true) && <p className="change-small change-about">{t('chatChange.alike')}</p>}
      {ask.more && <p className="change-small change-about">{t('chatChange.tooMany', { count: ask.more })}</p>}
      {others.length > 0 && <p className="change-small change-about">{t('chatChange.others', { names: `${others.slice(0, FIRST).map((id) => [title(id), dataset(id) && `(${dataset(id)})`].filter(Boolean).join(' ')).join(', ')}${others.length > FIRST ? ` +${others.length - FIRST}` : ''}` })}</p>}
    </div>
  );
}

/** One button for each day that the words can mean. */
function Days({ item, words, busy, onPick }: { item: ChangeItem; onPick: (day: string) => void } & Pick<Shown, 'words' | 'busy'>) {
  const { t } = useI18n();
  return (
    <div className="change-options">
      {words.days(item).map(({ id, text, more }) => (
        <Button key={id} type="button" size="sm" variant="outline" className="change-option" disabled={busy} onClick={() => onPick(id)}>
          <span>{t('chatChange.saveDay', { day: text })}</span>{more && <span className="change-label">{more}</span>}
        </Button>
      ))}
    </div>
  );
}

function ChangeCard({ item, words, busy, error, onAct }: { item: ChangeItem } & Shown) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const id = useId();
  const all = words.all(item);
  const press = (action: Action, body?: PressBody) => onAct(item, action, body);
  const added = addedIn(error(item));
  const problem = added ? item.status === 'accepted' && <UndoKept entries={added} others={item.ops.length > 1} busy={busy} onKeep={(keep) => press('undo', { keep })} /> : <Problem error={error(item)} stale={item.stale} />;
  const { open } = item;
  const opens = open && <Button type="button" size="sm" variant="ghost" aria-label={t('chatChange.openLabel', { name: open.title || t('records.untitled') })}
    onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: open.collectionId }, search: { record: open.id } })}>{t('chatChange.open')}</Button>;

  if (item.status === 'undone' || item.status === 'skipped') {
    return (
      <div className="change-card" data-state="past" tabIndex={-1} data-change-item={item.id}>
        <Row icon={<Undo2 aria-hidden="true" />}><p className="change-small"><span>{t(item.kept ? 'undoKept.partly' : item.status === 'undone' ? 'chatChange.undone' : 'chatChange.skipped')}</span> · {all}</p>{item.kept && open && <p className="change-small">{t('undoKept.stays', { names: open.title || t('records.untitled') })}</p>}</Row>
        {item.kept && <div className="change-buttons">{opens}</div>}
        {item.status === 'skipped' && <div className="change-buttons"><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => press('show')}>{t('chatChange.show')}</Button></div>}
        {problem}
      </div>
    );
  }
  if (item.status === 'accepted') {
    const [first] = item.ops;
    return (
      <div className="change-card" data-state="saved" tabIndex={-1} data-change-item={item.id}>
        <Row icon={<Check aria-hidden="true" />}><Lines item={item} words={words}>{item.same && <p className="change-small">{t('chatChange.same')}</p>}{item.atOnce && <p className="change-small">{t('chatChange.atOnce')}</p>}</Lines></Row>
        <div className="change-buttons">
          {opens}
          {!item.same && <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={t('chatChange.undoLabel', { what: all })} onClick={() => press('undo')}><Undo2 aria-hidden="true" />{t('chatChange.undo')}</Button>}
        </div>
        {item.old.map((old) => (
          <div key={old.id} className="change-still">
            <p>{old.ended ? t('chatChange.ended', { other: old.record.title }) : t('chatChange.still', { name: first?.op === 'set' ? words.named(item, first.recordId) : '', other: old.record.title, label: old.label })}</p>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => press(old.ended ? 'keep' : 'end', { connection: { id: old.id, updatedAt: old.updatedAt } })}>{t(old.ended ? 'chatChange.bringBack' : 'chatChange.end')}</Button>
          </div>
        ))}
        {problem}
      </div>
    );
  }
  const { ask, days } = item;
  return (
    <div className="change-card" data-state="open" tabIndex={-1} data-change-item={item.id} role="group" aria-labelledby={id}>
      <Row icon={ask || days ? <CircleHelp aria-hidden="true" /> : <Pencil aria-hidden="true" />}>
        <p id={id} className={ask || days ? 'change-ask' : 'sr-only'}>{days ? t('chatChange.whichDay', { said: days.said }) : ask ? t(ask.options.length > 1 || ask.others?.length ? 'chatChange.which' : 'chatChange.sure', { name: ask.name }) : t('chatChange.ask')}</p>
        <Lines item={item} words={words} />
        <Reason item={item} />
      </Row>
      {ask && !item.stale && (
        <Options item={item} ask={ask} words={words} busy={busy} onPick={(choice) => press('apply', { choice })} />
      )}
      {days && !item.stale && <Days item={item} words={words} busy={busy} onPick={(choice) => press('apply', { choice })} />}
      <Choice item={item} first words={words} busy={busy} onAct={onAct} />
      {problem}
    </div>
  );
}

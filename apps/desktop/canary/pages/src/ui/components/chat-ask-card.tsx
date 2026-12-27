import { Check, CircleHelp } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ANSWER_LIMIT, type AskCard, type AskPick, type AskQuestion } from '../../chat-asks/types';
import { asksValue, wrongValue } from '../../chat-asks/values';
import { answerText, optionsOf } from '../../chat-asks/words';
import type { ChatTurn } from '../../chat/types';
import { useI18n } from '../i18n';
import { askKey, type AskDraft, choose, draftOf, dropAsk, keepAsk, picksOf, startOf } from '../lib/ask-drafts';
import { AskValueField, showValue } from './chat-ask-value';
import './chat-change-card.css';
import './chat-ask-card.css';

/** A press this soon after the card came was meant for what stood there before. */
const SETTLE_MS = 500;

/** The message after a card, when there is one, and how many come after that. */
export interface AskNext { turn: ChatTurn; later: number }
export type AnswerAsk = (message: string, answers: AskPick[], replace?: string) => void;

/** Questions the chat's model asks. Sending writes the next message, and nothing else happens here. */
export function ChatAsk({ turn, card, next, going, threadId, disabled, fixed, onAnswer }: {
  turn: Pick<ChatTurn, 'id' | 'createdAt'>; card: AskCard; next?: AskNext;
  /** The next message is on its way. */
  going: boolean;
  threadId: string; disabled: boolean;
  /** An answer that was sent stays as it is, as in the small chat. */
  fixed?: boolean;
  onAnswer: AnswerAsk;
}) {
  const { t } = useI18n();
  const [changing, setChanging] = useState(false);
  const area = useRef<HTMLElement>(null);
  const answers = next?.turn.activity?.answers;
  const folded = going || (Boolean(next) && !changing);
  // The button that was pressed is gone, and the keyboard must not be nowhere.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (document.activeElement === document.body || !document.activeElement) area.current?.focus({ preventScroll: true });
  }, [folded]);
  const show = (open: boolean) => { pressed.current = true; setChanging(open); };
  return (
    <section ref={area} tabIndex={-1} aria-label={t('chatAsk.title')} className="change-area" data-chat-ask={folded ? 'answered' : 'open'}>
      {folded ? (
        <div className="change-card" data-state="saved">
          <div className="change-row"><Check aria-hidden="true" /><p className="change-text">{t('chatAsk.answered')}</p></div>
          {!fixed && answers && <div className="change-buttons"><Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => show(true)}>{t('chatAsk.change')}</Button></div>}
        </div>
      ) : (
        <AskForm key={askKey(turn, next?.turn)} name={askKey(turn, next?.turn)} card={card} answers={answers} later={next?.later}
          threadId={threadId} disabled={disabled} onKeep={next && (() => show(false))}
          onSend={(message, picks) => { pressed.current = true; onAnswer(message, picks, next?.turn.id); setChanging(false); }} />
      )}
    </section>
  );
}

function AskForm({ name, card, answers, later, threadId, disabled, onKeep, onSend }: {
  name: string; card: AskCard; answers?: AskPick[]; later?: number; threadId: string; disabled: boolean; onKeep?: () => void; onSend: (message: string, picks: AskPick[]) => void;
}) {
  const { t, language } = useI18n();
  const [draft, setDraft] = useState(() => draftOf(name, card, answers));
  const came = useRef(performance.now());
  const change = (at: number, next: (item: AskDraft) => AskDraft) => setDraft((all) => {
    const changed = all.map((item, index) => index === at ? next(item) : item);
    keepAsk(name, threadId, changed, answers);
    return changed;
  });
  const picks = picksOf(draft);
  const message = answerText(card, picks, language);
  const over = message.length - ANSWER_LIMIT;
  const answered = picks.some(({ picked, text, value }) => picked || text || value !== undefined);
  const wrong = card.questions.some((item, at) => {
    const { other, value, until } = draft[at]!;
    return asksValue(item.kind) && !other && (value === undefined ? until !== undefined : Boolean(wrongValue(item, { value, until })));
  });
  const form = useRef<HTMLDivElement>(null);
  const send = () => {
    if (disabled || wrong || over > 0) return;
    // Half a date or no number at all: it must not go out as nothing.
    const left = [...form.current?.querySelectorAll('input') ?? []].find(({ validity }) => validity?.customError);
    if (left) { left.reportValidity(); return; }
    onSend(message, picks);
  };
  // Leaving a field reads what stands in it, and sending must know that.
  const latest = useRef(send);
  latest.current = send;
  // Not the second click of a double click, or one that was on its way when the card came.
  const press = ({ detail }: MouseEvent) => { if (!(detail > 1) && performance.now() - came.current >= SETTLE_MS) latest.current(); };
  const keys = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    latest.current();
  };
  return (
    <div ref={form} className="change-card ask-card" data-state="open" onKeyDown={keys}>
      <p className="change-small ask-wide">{t('chatAsk.by')}</p>
      {card.questions.map((item, at) => (
        <Question key={at} item={item} draft={draft[at]!} disabled={disabled} onChange={(next) => change(at, next)} />
      ))}
      {onKeep && <p className="change-small ask-wide" data-ask-removes="">{!later ? t('chatAsk.again') : later === 1 ? t('chatAsk.removesOne') : t('chatAsk.removes', { count: later })}</p>}
      <p className="change-small ask-wide">{t('chatAsk.note')}</p>
      {over > 0 && <p role="alert" className="change-problem">{t('chatAsk.long', { count: over })}</p>}
      <div className="change-buttons ask-wide">
        <Button type="button" size="sm" disabled={disabled || wrong || over > 0} onClick={press}>{t(answered ? 'chatAsk.send' : 'chatAsk.sendDecide')}</Button>
        {onKeep && <Button type="button" size="sm" variant="ghost" onClick={() => { dropAsk(name); setDraft(startOf(card, answers)); onKeep(); }}>{t('chatAsk.keep')}</Button>}
      </div>
    </div>
  );
}

function Question({ item, draft, disabled, onChange }: {
  item: AskQuestion; draft: AskDraft; disabled: boolean; onChange: (next: (draft: AskDraft) => AskDraft) => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  // The arrows pass over a choice on their way to the next one, so its field must not take the keyboard then.
  const byArrow = useRef(false);
  const several = item.kind === 'multiple';
  const pick = (choice: number | 'other' | 'decide', on = true) => onChange((now) => choose(now, several, choice, on));
  const options = optionsOf(item, language);
  const decides = !draft.picked.length && !draft.other;
  const box = (choice: number | 'other' | 'decide', on: boolean, label: ReactNode, hint?: ReactNode) => {
    const [name, about] = [`${id}-${choice}`, hint ? `${id}-${choice}-hint` : undefined];
    return (
      <label key={choice} htmlFor={name} className="ask-option">
        {several ? <Checkbox id={name} checked={on} disabled={disabled} aria-labelledby={`${name}-label`} aria-describedby={about} onCheckedChange={(value) => pick(choice, value === true)} />
          : <RadioGroupItem id={name} value={String(choice)} aria-labelledby={`${name}-label`} aria-describedby={about} />}
        <span className="ask-words"><span id={`${name}-label`}>{label}</span>{hint && <span id={about} className="change-label">{hint}</span>}</span>
      </label>
    );
  };
  const own = (focus: boolean) => draft.other && <Own item={item} text={draft.text} disabled={disabled} focus={focus} onText={(text) => onChange((now) => ({ ...now, text }))} />;
  const choices = <>
    {options.map((option, at) => box(at, draft.picked.includes(at), <>{option.label}{option.recommended && ' '}{option.recommended && <span className="ask-best">{t('chatAsk.recommended')}</span>}</>, option.note))}
    {box('other', draft.other, t('chatAsk.other'))}
    {own(!byArrow.current)}
    {box('decide', decides, t('chatAsk.decide'), t('chatAsk.decideHint'))}
  </>;
  return (
    <div className="ask-question" role="group" aria-labelledby={`${id}-question`}
      onKeyDownCapture={({ key }) => { byArrow.current = key.startsWith('Arrow'); }} onPointerDownCapture={() => { byArrow.current = false; }}>
      <div className="change-row"><CircleHelp aria-hidden="true" /><p className="change-text"><span id={`${id}-question`} className="change-ask">{item.question}</span>{several && <span className="change-label">{t('chatAsk.several')}</span>}</p></div>
      {item.kind === 'text' ? <div className="ask-options">{own(false)}
        <p className="change-small ask-hint">{t('chatAsk.empty')}</p></div>
        : asksValue(item.kind) ? <div className="ask-options">
          {!draft.other && <AskValueField item={item} value={draft.value} until={draft.until} disabled={disabled} onChange={(value) => onChange((now) => ({ ...now, ...value }))} />}
          <label htmlFor={`${id}-own`} className="ask-option">
            <Checkbox id={`${id}-own`} checked={draft.other} disabled={disabled} aria-labelledby={`${id}-own-label`} onCheckedChange={(value) => pick('other', value === true)} />
            <span className="ask-words" id={`${id}-own-label`}>{t('chatAsk.other')}</span>
          </label>
          {own(true)}
        </div>
        : several ? <div className="ask-options">{choices}</div>
          : <RadioGroup className="ask-options" aria-labelledby={`${id}-question`} disabled={disabled} value={draft.other ? 'other' : decides ? 'decide' : String(draft.picked[0])}
            onValueChange={(value) => pick(value === 'other' || value === 'decide' ? value : Number(value))}>{choices}</RadioGroup>}
    </div>
  );
}

/** Words of the person's own, typed. A recording made here would not belong to its chat, so there is no microphone. */
function Own({ item, text, disabled, focus, onText }: {
  item: AskQuestion; text: string; disabled: boolean; focus?: boolean; onText: (text: string) => void;
}) {
  const { t } = useI18n();
  const field = useRef<HTMLTextAreaElement>(null);
  const began = useRef(text);
  // Chosen just now, not when a chat with such a choice is opened again.
  useEffect(() => { if (focus && !began.current) field.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="ask-own">
      <Textarea ref={field} value={text} rows={2} disabled={disabled} aria-label={t('chatAsk.ownLabel', { question: item.question })} placeholder={t('chatAsk.placeholder')}
        onChange={(event) => onText(event.target.value)} />
    </div>
  );
}

/** What the person answered, in their own message. */
export function AskAnswers({ card, answers }: { card: AskCard; answers: readonly AskPick[] }) {
  const { t, language } = useI18n();
  return (
    <dl className="ask-answers">
      {card.questions.map((item, at) => {
        const { picked = [], text, ...value } = answers[at] ?? {};
        const options = optionsOf(item, language);
        const said = [...picked.flatMap((place) => options[place]?.label ?? []), ...(value.value === undefined ? [] : [showValue(item, value, language)]), ...(text ? [text] : [])];
        return <div key={at}><dt>{item.question}</dt>{(said.length ? said : [t('chatAsk.decide')]).map((words, index) => <dd key={index}>{words}</dd>)}</div>;
      })}
    </dl>
  );
}

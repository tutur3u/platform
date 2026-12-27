import { AudioLines, Info, Mic, MicOff, PhoneOff, Search, VolumeX, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { nearLimit, unanswered, unsavedExchanges } from '../lib/talk-turns';
import { transcriptText } from '../lib/voice-transcript';
import type { HeldTalk, KeptTalk } from '../spoken';
import { inSight, type TalkPhase, type TalkPlace } from '../talk-place';
import { type Talk, TalkStart, useSpent, useTalk } from './talk-session';
import { TalkTurns } from './talk-turns';
import { clock, LevelBar, VoiceDraft, VoiceError, VoiceInstead } from './voice-parts';
import { RecordsSwitch, TalkRecord } from './voice-records';
import './talk-in-chat.css';

const LOOK_MS = 500;
/** How long the end of a talk waits for its last message to stand in the chat. */
const SAVED_MS = 2_000;

/**
 * A spoken conversation with Gemini Live in the chat it belongs to: its bar in place of the question box, and what is
 * said behind the messages. The microphone is open only while the bar is on the page and in sight.
 */
export function TalkInChat({ threadId, place, review, note, kept, room, disabled, onText, onHold, leave, close, done }: {
  threadId: string; place: TalkPlace; review: boolean; /** What to do with the permission afterwards. */ note: boolean; kept?: KeptTalk; room: number;
  /** An answer is being written in this chat, or it is being changed. */
  disabled: boolean;
  onText: (text: string) => void; onHold: (item: KeptTalk) => HeldTalk;
  /** For something else that begins. */
  leave: () => void;
  /** By hand: what was said and is not in the chat can be brought back for a moment. */
  close: () => void;
  /** Nothing of it is left to keep. */
  done: () => void;
}) {
  const { t } = useI18n();
  const talk = useTalk({ threadId, kept, onHold });
  const { state, chat, stale, before } = talk;
  const { phase, turns, lookups } = state;
  const [source, setSource] = useState<AskSource>();
  const root = useRef<HTMLDivElement>(null);
  const calls = phase === 'connecting' || phase === 'live';
  const draft = phase === 'ended' && turns.length > 0 && (!state.saved || Boolean(state.unsaved));
  // Ended by the person, and nothing is left to say: the question box comes back by itself.
  const clean = phase === 'ended' && state.reason === 'stopped' && !state.error && !draft;
  const view: TalkPhase = phase === 'idle' ? 'asks' : calls || clean ? 'on' : 'over';

  const { onPhase, opens } = place;
  useLayoutEffect(() => onPhase(view), [onPhase, view]);
  useLayoutEffect(() => () => onPhase(undefined), [onPhase]);
  useEffect(() => {
    if (!calls) return;
    opens.current = setSource;
    return () => { opens.current = undefined; setSource(undefined); };
  }, [calls, opens]);
  const listens = useRef(calls);
  listens.current = calls;
  const listened = useRef(false);
  if (calls) listened.current = true;
  useEffect(() => () => { if (listens.current) toast.info(t('talk.left'), { position: 'top-center' }); }, []);
  const stop = useRef(talk.stop);
  stop.current = talk.stop;
  useEffect(() => {
    if (!calls) return;
    let hidden = 0;
    // Once can be a window that is on its way in or out.
    const timer = setInterval(() => { hidden = inSight(root.current) ? 0 : hidden + 1; if (hidden > 1) stop.current('covered'); }, LOOK_MS);
    return () => clearInterval(timer);
  }, [calls]);
  // They stood among the messages, and the ones that were answered stay there.
  useEffect(() => {
    if (phase !== 'ended' || draft || !listened.current || state.reason === 'changed') return;
    const words = unanswered(turns);
    if (words) toast.info(t('talk.unanswered'), { duration: 10_000, position: 'top-center', action: { label: t('voice.add'), onClick: () => onText(words) } });
  }, [phase]);
  useEffect(() => {
    if (!clean) return;
    let here = true;
    void Promise.race([talk.refreshed.current, new Promise((resolve) => setTimeout(resolve, SAVED_MS))]).then(() => { if (here) done(); });
    return () => { here = false; };
  }, [clean]);
  // The button that was pressed is gone. Not on one that opens the microphone or ends the talk: a second press would do that unread.
  useEffect(() => {
    const timer = setTimeout(() => root.current?.focus({ preventScroll: true }), 50);
    return () => clearTimeout(timer);
  }, [view]);

  const stored = chat?.turns;
  const exchanges = useMemo(() => unsavedExchanges({ turns: stale ? turns.filter(({ role }) => role === 'user') : turns, lookups: stale ? [] : lookups }, stored ?? [], before), [turns, lookups, stored, before, stale]);
  return (
    <>
      {place.log && (calls || clean) && createPortal(<TalkTurns exchanges={exchanges} style={talk.natural ? 'natural' : 'turns'} first={!stored?.length} onOpen={setSource} />, place.log)}
      {place.dock && createPortal(
        <div ref={root} tabIndex={-1} role="group" aria-label={t('voice.talk')} className="talk-box" data-talk={view} data-working={view === 'on' || draft || undefined}
          onKeyDown={(event) => {
            // While the microphone is on, Escape does nothing here: a talk ends with its button.
            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || view === 'on') return;
            event.preventDefault();
            close();
          }}>
          {view === 'asks' ? <Panel title={t('voice.talk')} help={t('voice.talkHelp')} onClose={close}>
            {note && <p role="note" className="text-sm">{t('voice.micNote')}</p>}
            <TalkStart talk={talk} review={review} disabled={disabled} leave={leave} />
          </Panel> : view === 'over' ? <Panel title={t('voice.talk')} onClose={close}>
            {state.error ? <VoiceError error={state.error} /> : <p role="status" className="text-sm">{t(talk.read ? 'talk.endedRead' : `voice.ended.${state.reason ?? 'closed'}`)}</p>}
            {state.saved > 0 && <p className="text-muted-foreground text-sm">{t('talk.savedHere')}</p>}
            {state.unsaved && <p role="alert" className="text-destructive text-sm">{t('talk.unsaved')}</p>}
            {draft
              ? <VoiceDraft key={talk.erased.current} room={room} initial={talk.last.current.text ?? transcriptText(turns, { user: t('voice.you'), model: 'Gemini' })} disabled={disabled}
                  onEdit={(text) => { talk.last.current.text = text; }} onAdd={(text) => { onText(text); done(); }}>
                  <Button variant="ghost" onClick={talk.again}>{t('voice.newTalk')}</Button>
                </VoiceDraft>
              : <DialogFooter><Button variant="outline" onClick={talk.again}>{t('voice.newTalk')}</Button></DialogFooter>}
          </Panel> : <TalkBar talk={talk} note={note} over={!calls} source={source} onBack={() => setSource(undefined)} bar={root} />}
        </div>, place.dock)}
    </>
  );
}

/** Before and after a talk, when no microphone is open. */
function Panel({ title, help, onClose, children }: { title: string; help?: string; onClose: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section className="talk-panel">
      <header>
        <div className="min-w-0">
          <h2 className="font-medium text-sm">{title}</h2>
          {help && <p className="text-muted-foreground text-sm">{help}</p>}
        </div>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('app.close')} title={t('app.close')} onClick={onClose}><X aria-hidden="true" /></Button>
      </header>
      {children}
    </section>
  );
}

/** The sign that the microphone is on, with the ways to silence and to end it. */
function TalkBar({ talk, note, over, source, onBack, bar }: { talk: Talk; note: boolean; /** Ended, and its last message comes in. */ over: boolean; source?: AskSource; onBack: () => void; bar: RefObject<HTMLDivElement | null> }) {
  const { t } = useI18n();
  const id = useId();
  const spentOf = useSpent();
  const [open, setOpen] = useState(false);
  const [pressed, setPressed] = useState(false);
  const { state, left, save } = talk;
  const { phase, muted, speaking, away, lookupRoom } = state;
  const live = phase === 'live' && !pressed;
  const ending = pressed || over;
  const looking = state.lookups.some((lookup) => lookup.state === 'running');
  const status = ending ? state.saves ? 'talk.ending' : 'talk.closing' : phase === 'connecting' ? 'voice.connecting' : away ? 'voice.away' : speaking ? 'voice.speaking' : looking ? 'talk.looking' : muted ? 'voice.muted' : 'voice.listening';
  const Mark = muted || ending ? MicOff : speaking ? AudioLines : looking ? Search : Mic;
  const near = nearLimit(left, lookupRoom);
  const spent = spentOf(state.cost);
  const time = t('voice.left', { time: clock(left) });
  const looked = lookupRoom && t('talk.room', { n: Math.min(lookupRoom.lookups, lookupRoom.mostLookups), max: lookupRoom.mostLookups });
  const nearly = [near.time && time, near.lookups && looked].filter(Boolean);
  return (
    <>
      {source && !ending && <TalkRecord key={source.id} source={source} onBack={onBack} />}
      {open && !ending && (
        <div id={id} className="talk-info">
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-sm tabular-nums">
            {spent && <span>{spent}</span>}{looked && <span>{looked}</span>}{phase === 'live' && <span>{time}</span>}
          </p>
          {state.saves
            ? <RecordsSwitch on={state.records} disabled={!state.records || save.isPending} hint={t(state.records ? 'talk.lookOn' : 'talk.lookEnded')} onChange={(next) => { if (!next) save.mutate({ on: false }); }} />
            : <p className="text-muted-foreground text-sm">{t('talk.lookOff')}</p>}
          <VoiceError error={save.error} />
        </div>
      )}
      <VoiceInstead instead={state.instead} className="talk-line" />
      {note && <p role="note" className="talk-line">{t('voice.micNote')}</p>}
      {live && nearly.length > 0 && !open && <p role="status" className="talk-line tabular-nums">{nearly.join(' · ')}</p>}
      <div className="talk-row">
        <span className="talk-mark" data-sign data-state={ending ? 'off' : muted ? 'muted' : speaking ? 'speaking' : 'on'} aria-hidden="true"><Mark /></span>
        <div className="talk-says">
          <span role="status">{t(status)}</span>
          <LevelBar ref={talk.level} />
        </div>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('talk.info')} title={t('talk.info')} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}><Info aria-hidden="true" /></Button>
        <Button type="button" variant="ghost" size="icon" className="size-9" disabled={!live || !speaking} aria-label={t('voice.hush')} title={t('voice.hush')} onClick={talk.hush}><VolumeX aria-hidden="true" /></Button>
        <Button type="button" variant={muted ? 'secondary' : 'ghost'} size="icon" className="size-9" disabled={!live} aria-pressed={muted} aria-label={t('voice.mute')} title={t('voice.mute')} onClick={() => talk.mute(!muted)}>
          {muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
        </Button>
        <Button type="button" variant="destructive" size="sm" className="talk-end" data-sign disabled={ending} onClick={() => { setPressed(true); bar.current?.focus({ preventScroll: true }); talk.stop(); }}><PhoneOff aria-hidden="true" />{t('voice.endTalk')}</Button>
      </div>
    </>
  );
}

import { AudioLines, Mic } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SWITCHES } from '../../switches';
import type { LocalSpeechStatus } from '../../voice/local-catalog';
import { dictationKeys } from '../dictation';
import { useI18n } from '../i18n';
import { offerKeyboard } from '../chat-keyboard';
import { voiceShown } from '../lib/voice-shown';
import { reader } from '../reader';
import { closeTalk, dictate as record, dictating, guardOpened, type HeldTalk, type Kept, type KeptTalk, keepSpoken, placeWords, showSpoken, spokenIn, useSpoken } from '../spoken';
import type { TalkPlace } from '../talk-place';
import { useLocalSpeech } from '../voice-local-api';
import { microphoneNote, voicePreferences } from '../voice-preferences';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';
import { windowOpen } from './dictation-bar';
import { TalkInChat } from './talk-in-chat';
import { VoiceChat } from './voice-chat';
import { VoiceDictation } from './voice-dictation';
import './dictation-bar.css';

/** Long enough to be read after the window has gone. */
const FRESH_MS = 8_000;
/** From this length on, in seconds, a recording stays when its window is closed. */
const DEAR = 20;
/** The keyboard is in a box of a question card. What is said must not go into the message instead, unseen. */
const inCard = () => { const at = document.activeElement; return Boolean(at?.matches('textarea, input') && at.closest('.ask-question')); };
/** True for a moment once the model chosen for dictating has come onto this Mac, whichever window asked for it. */
function useFresh(status: LocalSpeechStatus | undefined, open: boolean) {
  const [fresh, setFresh] = useState(false);
  const { dictation } = voicePreferences();
  const here = status?.supported ? status.models.find((model) => model.id === dictation)?.downloaded : undefined;
  const before = useRef({ dictation, here });
  useLayoutEffect(() => {
    if (here && before.current.here === false && before.current.dictation === dictation) setFresh(true);
    before.current = { dictation, here };
  }, [dictation, here]);
  useEffect(() => {
    if (!fresh || open) return;
    const timer = setTimeout(() => setFresh(false), FRESH_MS);
    return () => clearTimeout(timer);
  }, [fresh, open]);
  return [fresh, setFresh] as const;
}

type VoiceProps = {
  threadId: string;
  place?: TalkPlace;
  /** The memories or the skill of the chat changed and nobody has looked at them yet. */
  review: boolean;
  room: number; disabled: boolean; onText: (text: string) => void;
};

/**
 * Dictate and Talk, for the chat composer. `onText` puts words into the unsent message. With a model on
 * this Mac, Dictate records at once in the bar above; everything else is asked in a window first. A talk takes the
 * place of the question box, where there is a `place` for it. Nothing else can start one.
 */
export const VoiceControls = (props: VoiceProps) => voiceShown() ? <Controls {...props} /> : null;

function Controls({ threadId, place, review, room, disabled, onText }: VoiceProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'dictate' | 'talk'>();
  const [note, setNote] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** What the window begins with: something kept, or a recording that the model on this Mac could not write down. */
  const [kept, setKept] = useState<Kept>();
  /** What becomes of what stands in the window when it goes away: it stays with the chat, or was closed by hand, or is done with. */
  const keeping = useRef<'keep' | 'closed' | 'done'>('keep');
  const speech = useLocalSpeech();
  const [fresh, setFresh] = useFresh(speech.status.data, mode !== undefined);
  const busy = useSpoken(threadId).dictations.length > 0;
  const inChat = SWITCHES.talkInChat && mode === 'talk' && Boolean(place?.dock);
  const leave = () => {
    setMode(undefined);
    setKept(undefined);
    // The question box is there again, for whoever did not go on to something else.
    if (inChat) setTimeout(() => offerKeyboard(box.current?.closest('.chat-composer')?.querySelector('textarea') ?? null), 50);
  };
  const close = () => { keeping.current = kept ? 'keep' : 'closed'; leave(); };
  const done = () => { keeping.current = 'done'; leave(); };
  const keep = (item: Kept) => {
    // X or Escape can be a slip, and a long recording cannot be said again.
    if (keeping.current === 'keep' || (keeping.current === 'closed' && item.clip?.take && (item.clip.seconds ?? 0) >= DEAR)) keepSpoken(threadId, item);
    else if (keeping.current === 'closed') item.clip?.done?.();
  };
  /** For a talk, which can still be saving its last answer when its window is gone. */
  const hold = (item: KeptTalk): HeldTalk => {
    const how = keeping.current;
    const { update, undo, forget, here } = closeTalk(threadId, item);
    return { update, end: (lost) => {
      if (!lost || how === 'done' || !here()) forget();
      else if (how === 'keep') undo(false);
      // X or Escape can be a slip.
      else toast(t('voice.talkClosed'), { duration: 10_000, position: 'top-center', action: { label: t('app.undo'), onClick: () => undo(!windowOpen()) }, onAutoClose: forget, onDismiss: forget });
    } };
  };
  const show = (item: Kept) => { reader.stop(); keeping.current = 'keep'; setKept(item); setMode(item.mode); };
  // The microphone would hear a message that is being read aloud.
  const open = (next: 'dictate' | 'talk') => { reader.stop(); keeping.current = 'keep'; setNote(microphoneNote()); setMode(next); };
  /** A press that waits to hear whether a model is here. Undefined once it was taken back. */
  const asked = useRef<object>(undefined);
  const dictate = async () => {
    setFresh(false);
    // What was said before is not in the message yet: its own buttons come first.
    if (spokenIn(threadId).dictations.some((item) => item.kept)) { document.querySelector<HTMLElement>('[data-dictation] button')?.focus(); return; }
    const press = asked.current = {};
    const engine = voicePreferences().dictation;
    // The microphone stays closed until it is certain that a model is here.
    const status = engine === 'cloud' ? undefined : speech.status.data ?? (await speech.status.refetch()).data;
    // While it waited, the person can have let go, pressed again, opened a window or left.
    if (gone.current || asked.current !== press) return;
    asked.current = undefined;
    if (latest.current.disabled || latest.current.open || windowOpen() || inCard()) return;
    const ready = status?.supported && status.models.find((model) => model.id === engine)?.downloaded;
    if (engine === 'cloud' || !ready) open('dictate');
    else record(threadId, engine);
  };
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const latest = useRef({ dictate, show, disabled, open: Boolean(mode), early: '' });
  latest.current = { dictate, show, disabled, open: Boolean(mode), early: t('voice.heldTooShort') };
  // Its row is gone while its window is open, but closing the page still asks.
  useEffect(() => kept && guardOpened(), [kept]);
  useEffect(() => showSpoken(threadId, (item) => {
    // Undo of an earlier one can come while a talk is on. It waits, and does not end that.
    if (latest.current.open) keepSpoken(threadId, item);
    else latest.current.show(item);
  }), [threadId]);
  useEffect(() => {
    const keys = dictationKeys({
      active: () => Boolean(asked.current) || Boolean(dictating(threadId)),
      start: () => { if (!latest.current.disabled && !latest.current.open && !windowOpen() && !inCard()) void latest.current.dictate(); },
      stop: () => { if (asked.current) asked.current = undefined; else dictating(threadId)?.stop(); },
      letGo: () => {
        if (asked.current || dictating(threadId)?.current()?.name === 'opening') toast.info(latest.current.early, { position: 'top-center' });
        if (asked.current) asked.current = undefined; else dictating(threadId)?.stop();
      },
    });
    window.addEventListener('keydown', keys.keydown);
    window.addEventListener('keyup', keys.keyup);
    window.addEventListener('blur', keys.blur);
    return () => {
      window.removeEventListener('keydown', keys.keydown);
      window.removeEventListener('keyup', keys.keyup);
      window.removeEventListener('blur', keys.blur);
    };
  }, [threadId]);
  return (
    <div ref={box} className="relative flex shrink-0 items-center">
      {fresh && <p role="status" className="dictation-ready">{t('voice.ready')}</p>}
      <DropdownMenu onOpenChange={(next) => { if (next) setFresh(false); }}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" data-ready={fresh || undefined} className="dictation-start" disabled={disabled || busy} aria-label={t('settings.tab.voice')} title={t('voice.menuHint')}>
            <Mic aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void dictate()}><Mic />{t('voice.dictate')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open('talk')}><AudioLines />{t('voice.talk')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {inChat && place && <TalkInChat threadId={threadId} place={place} review={review} note={note} kept={kept?.mode === 'talk' ? kept : undefined} room={room} disabled={disabled} onText={onText} onHold={hold} leave={leave} close={close} done={done} />}
      <Dialog open={Boolean(mode) && !inChat} onOpenChange={(next) => { if (!next) close(); }}>
        {/* A stray click outside must not drop a recording or a talk. */}
        <DialogContent className="max-h-[90dvh] overflow-y-auto" onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => { if (fresh) { event.preventDefault(); box.current?.closest('.chat-composer')?.querySelector('textarea')?.focus(); } }}>
          <DialogHeader>
            <DialogTitle>{t(mode === 'talk' ? 'voice.talk' : 'voice.dictate')}</DialogTitle>
            <DialogDescription>{t(mode === 'talk' ? 'voice.talkHelp' : 'voice.dictateHelp')}</DialogDescription>
          </DialogHeader>
          {note && <p role="note" className="text-sm">{t('voice.micNote')}</p>}
          {mode === 'talk' && <VoiceChat threadId={threadId} review={review} kept={kept?.mode === 'talk' ? kept : undefined} room={room} disabled={disabled} onText={onText} onHold={hold} leave={leave} done={done} />}
          {mode === 'dictate' && <VoiceDictation kept={kept?.mode === 'dictate' ? kept : undefined} disabled={disabled} onText={(text) => { if (text.length > room) placeWords(threadId, text); else onText(text); }} onKeep={keep} onReady={done} onRecord={(model) => { done(); record(threadId, model); }} leave={leave} done={done} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

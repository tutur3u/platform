import { AudioLines, Copy, Mic, RotateCcw, Square, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SpeechModelId } from '../../voice/local-catalog';
import type { Leftover } from '../../voice/types';
import { SWITCHES } from '../../switches';
import { ApiError } from '../api';
import type { Dictation } from '../dictation';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { openWindows } from '../lib/voice-audio';
import { dropLeftover, offered, takeBack, useLeftovers } from '../leftovers';
import { discardKept, type Kept, openKept, recall, rows, useSpoken } from '../spoken';
import { microphoneNote, voicePreferences } from '../voice-preferences';
import { clock, LevelBar, showLevel, VoiceInstead } from './voice-parts';
import './reading-bar.css';
import './dictation-bar.css';

/** A window that lies over the chat, such as Settings. One that holds the chat itself does not count. */
export const windowOpen = (inside?: Element | null) => openWindows()
  .some((window) => !inside || !window.contains(inside));

const numbers = new WeakMap<object, number>();
let count = 0;
/** Tells one bar from the next. */
const keyOf = (item: object) => numbers.get(item) ?? (numbers.set(item, count += 1), count);

/** Above the question box: what was said in this chat and is not in the message yet. Looks like the bar for reading aloud. */
export function DictationBar({ chat }: { chat: string }) {
  const spoken = useSpoken(chat);
  const left = useLeftovers();
  return <>
    {left.map((item) => <LeftBar key={item.id} chat={chat} item={item} />)}
    {rows(spoken).map((item) => <KeptBar key={keyOf(item)} chat={chat} item={item} />)}
    {spoken.dictations.map((item) => <Bar key={keyOf(item)} chat={chat} dictation={item} />)}
  </>;
}

/** A talk or a recording whose window was open when the chat was left. */
function KeptBar({ chat, item }: { chat: string; item: Kept }) {
  const { t } = useI18n();
  const Icon = item.mode === 'talk' ? AudioLines : Mic;
  return (
    <div className="reading-bar" role="group" aria-label={t(item.mode === 'talk' ? 'voice.talk' : 'voice.dictate')} data-kept>
      <div className="reading-bar-row">
        <Icon aria-hidden="true" className="mx-2 size-4 shrink-0" />
        <span className="reading-bar-state">{t(item.mode === 'talk' ? 'voice.keptTalk' : item.text ? 'voice.keptText' : 'voice.keptClip')}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => openKept(chat, item)}>{t('voice.keptOpen')}</Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('voice.discard')} title={t('voice.discard')} onClick={() => discardKept(chat, item)}><X aria-hidden="true" /></Button>
      </div>
    </div>
  );
}

/** What was said before Lumen or its window ended, and never reached a message. */
function LeftBar({ chat, item }: { chat: string; item: Leftover }) {
  const { t, language } = useI18n();
  useEffect(() => offered(item), [item]);
  return (
    <div className="reading-bar" role="group" aria-label={t('voice.leftTitle')} data-left>
      <div className="reading-bar-row">
        <Mic aria-hidden="true" className="mx-2 size-4 shrink-0" />
        <span className="reading-bar-state" role="status">{t('voice.leftTitle')}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => takeBack(chat, item)}>{t('voice.leftBack')}</Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('voice.leftDelete')} title={t('voice.leftDelete')} onClick={() => dropLeftover(item)}><X aria-hidden="true" /></Button>
      </div>
      <p className="reading-bar-note">{new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(item.at)} · {clock(item.seconds)}</p>
      <p className="reading-bar-note">{t('voice.leftHint')}</p>
    </div>
  );
}

/** From this length on, a slip of Escape can be taken back. */
const DEAR = 20;

function Bar({ chat, dictation }: { chat: string; dictation: Dictation }) {
  const state = dictation.current()!;
  const { t, errorMessage } = useI18n();
  const level = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [note] = useState(microphoneNote);
  const since = state.name === 'recording' ? state.since : 0;
  useEffect(() => {
    setSeconds(0);
    if (!since) return;
    const timer = setInterval(() => setSeconds((Date.now() - since) / 1000), 250);
    return () => clearInterval(timer);
  }, [since]);
  const said = useRef<HTMLParagraphElement>(null);
  const words = state.name === 'recording' || state.name === 'writing' ? state.text : undefined;
  useLayoutEffect(() => { if (said.current) said.current.scrollTop = said.current.scrollHeight; }, [words]);
  /** Escape can be a slip, and an hour of speech cannot be said again. */
  const drop = () => {
    const now = dictation.current();
    const long = now?.name === 'recording' ? (Date.now() - now.since) / 1000 : now?.name === 'writing' ? now.seconds ?? 0 : now?.name === 'failed' && !now.text ? now.clip?.seconds ?? 0 : 0;
    const clip = long >= DEAR ? dictation.setAside() : undefined;
    if (!clip) return dictation.discard();
    const model = voicePreferences().dictation as SpeechModelId;
    let back = false;
    const forget = () => { if (!back) clip.take.drop(); };
    toast(t('voice.dropped'), { duration: 10_000, position: 'top-center', onAutoClose: forget, onDismiss: forget,
      action: { label: t('app.undo'), onClick: () => { back = recall(chat, model, clip); } } });
  };
  const slept = state.name === 'writing' && state.slept;
  useEffect(() => { if (slept) toast.info(t('voice.slept'), { duration: 20_000, position: 'top-center' }); }, [slept]);
  const missing = state.name === 'writing' ? state.missing : undefined;
  useEffect(() => { if (missing) toast.warning(t('voice.missing', { time: clock(missing) }), { duration: 20_000, position: 'top-center' }); }, [missing]);
  const lost = state.name === 'writing' ? state.lost : undefined;
  useEffect(() => { if (lost) toast.warning(t('voice.lost', { time: clock(Math.ceil(lost)) }), { duration: 20_000, position: 'top-center' }); }, [lost]);
  // The microphone is open only while this stands on the page.
  useLayoutEffect(() => dictation.bar(), [dictation]);
  useEffect(() => {
    dictation.onLevel = (value) => showLevel(level, value);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      // There Escape closes the window, and must not drop what was said.
      if (windowOpen(group.current)) return;
      event.preventDefault();
      event.stopPropagation();
      drop();
    };
    // Before the question box, where Escape ends a reply or an edit.
    window.addEventListener('keydown', escape, true);
    return () => {
      dictation.onLevel = undefined;
      window.removeEventListener('keydown', escape, true);
    };
  }, []);
  // A window that opens over the chat would hide that the microphone is on.
  useEffect(() => {
    const look = () => { if (windowOpen(group.current)) dictation.stop(); };
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-state'] });
    return () => watch.disconnect();
  }, [state.name]);
  const failed = state.name === 'failed';
  return (
    <div ref={group} className="reading-bar" role="group" aria-label={t('voice.dictate')} data-dictation data-working={dictation.waiting || undefined}>
      <div className="reading-bar-row">
        {failed
          ? (state.clip || state.text) && <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('voice.again')} title={t('voice.again')} onClick={() => dictation.retry()}><RotateCcw aria-hidden="true" /></Button>
          : <Button type="button" variant="ghost" size="icon" className="size-8 dictation-stop" disabled={state.name !== 'recording'} aria-label={t('voice.finish')} title={t('voice.finish')} onClick={() => dictation.stop()}><Square aria-hidden="true" /></Button>}
        <span className="reading-bar-state" role={failed ? undefined : 'status'}>
          {failed ? t(state.text ? 'voice.notPlaced' : 'voice.notWritten') : t(state.name === 'opening' ? 'voice.opening' : state.name === 'writing' ? 'voice.writing' : 'voice.recording')}
          {state.name === 'recording' && <span className="reading-bar-part" aria-hidden="true">{clock(seconds)}</span>}
          {state.name === 'writing' && (state.seconds ?? 0) > 60 && <span className="reading-bar-part">{clock(Math.min(state.written ?? 0, state.seconds!))} / {clock(state.seconds!)}</span>}
        </span>
        {state.name === 'recording' && <div className="dictation-level"><LevelBar ref={level} /></div>}
        <kbd className="dictation-key">Esc</kbd>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('voice.discard')} title={t('voice.discardHint')} onClick={drop}><X aria-hidden="true" /></Button>
      </div>
      {'instead' in state && <VoiceInstead instead={state.instead} className="reading-bar-note" />}
      {note && <p role="note" className="reading-bar-note">{t('voice.micNote')}</p>}
      {state.name === 'recording' && state.unkept && <p role="note" className="reading-bar-note">{t(state.unkept === 'space' ? 'voice.noSpace' : 'voice.noKeychain')}</p>}
      {words && <div className="reading-bar-note"><p ref={said} className="dictation-said" tabIndex={0} role="group" aria-label={t('voice.said')}>{words}</p></div>}
      {failed && (
        <div className="reading-bar-note">
          <p role="alert">{errorMessage(state.error)}</p>
          {state.text && (
            <>
              <p className="dictation-said" tabIndex={0} role="group" aria-label={t('voice.said')}>{state.text}</p>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void copyText(state.text!).then((copied) => copied ? toast.success(t('models.copied')) : toast.error(t('voice.copyFailed')))}><Copy aria-hidden="true" />{t('conversation.copy')}</Button>
            </>
          )}
          {SWITCHES.voiceKeep && state.clip && state.error instanceof ApiError && state.error.code.startsWith('voice_local_') && (
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => dictation.useGoogle()}>{t('voice.useGoogleOnce')}</Button>
          )}
        </div>
      )}
    </div>
  );
}

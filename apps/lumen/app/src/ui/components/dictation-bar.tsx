import { AudioLines, Copy, Mic, RotateCcw, Square, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DICTATION_MAX_MS } from '../../voice/types';
import { ApiError } from '../api';
import type { Dictation } from '../dictation';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { openWindows } from '../lib/voice-audio';
import { dropKept, type Kept, openKept, rows, useSpoken } from '../spoken';
import { microphoneNote } from '../voice-preferences';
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
  return <>
    {rows(spoken).map((item) => <KeptBar key={keyOf(item)} chat={chat} item={item} />)}
    {spoken.dictations.map((item) => <Bar key={keyOf(item)} dictation={item} />)}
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
        <span className="reading-bar-state">{t(item.mode === 'talk' ? 'voice.keptTalk' : item.clip ? 'voice.keptClip' : 'voice.keptText')}</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => openKept(chat, item)}>{t('voice.keptOpen')}</Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('voice.discard')} title={t('voice.discard')} onClick={() => dropKept(chat, item)}><X aria-hidden="true" /></Button>
      </div>
    </div>
  );
}

function Bar({ dictation }: { dictation: Dictation }) {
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
      dictation.discard();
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
          {state.name === 'recording' && <span className="reading-bar-part" aria-hidden="true">{clock(seconds)} / {clock(DICTATION_MAX_MS / 1000)}</span>}
        </span>
        {state.name === 'recording' && <div className="dictation-level"><LevelBar ref={level} /></div>}
        <kbd className="dictation-key">Esc</kbd>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('voice.discard')} title={t('voice.discardHint')} onClick={() => dictation.discard()}><X aria-hidden="true" /></Button>
      </div>
      {'instead' in state && <VoiceInstead instead={state.instead} className="reading-bar-note" />}
      {note && <p role="note" className="reading-bar-note">{t('voice.micNote')}</p>}
      {failed && (
        <div className="reading-bar-note">
          <p role="alert">{errorMessage(state.error)}</p>
          {state.text && (
            <>
              <p className="dictation-said" tabIndex={0} role="group" aria-label={t('voice.said')}>{state.text}</p>
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void copyText(state.text!).then((copied) => copied ? toast.success(t('models.copied')) : toast.error(t('voice.copyFailed')))}><Copy aria-hidden="true" />{t('conversation.copy')}</Button>
            </>
          )}
          {state.clip && state.error instanceof ApiError && state.error.code.startsWith('voice_local_') && (
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => dictation.useGoogle()}>{t('voice.useGoogleOnce')}</Button>
          )}
        </div>
      )}
    </div>
  );
}

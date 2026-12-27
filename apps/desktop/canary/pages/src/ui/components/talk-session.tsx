import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AudioLines } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import { observedChat } from '../../chat/types';
import { chatQuery } from '../chat-api';
import { useI18n } from '../i18n';
import { recordsQuery, useSaveRecords } from '../lib/live-records';
import { type CallState, IDLE_CALL, VoiceCall } from '../lib/voice-call';
import { keptPlayer } from '../lib/kept-player';
import { reader } from '../reader';
import { erasures, type HeldTalk, type KeptTalk, keptTalk, speaking, useErasures } from '../spoken';
import { saveVoicePreferences, voicePreferences } from '../voice-preferences';
import { showLevel, VoiceConsent, VoiceError } from './voice-parts';
import { NearbyNotice, RecordsNotice, RecordsSwitch, useScopeLine } from './voice-records';

const own = (now: CallState): CallState => ({ ...now, lookups: [], turns: now.turns.filter((turn) => turn.role === 'user') });

/** One talk after another in one chat, whatever it looks like. When this goes away the microphone, playback and connection stop with it. */
export function useTalk({ threadId, kept, onHold }: { threadId: string; kept?: KeptTalk; onHold: (item: KeptTalk) => HeldTalk }) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const chat = useQuery(chatQuery(threadId)).data;
  const records = useQuery(recordsQuery);
  const save = useSaveRecords();
  const [state, setState] = useState<CallState>(kept?.state ?? IDLE_CALL);
  /** The same, also after this is gone, and the transcript as the person changed it. */
  const last = useRef<{ state: CallState; text?: string }>({ state, text: kept?.text });
  const erased = useRef(erasures());
  const held = useRef<HeldTalk>(undefined);
  const item = () => {
    const { state: now, text } = last.current;
    return erased.current === erasures() ? keptTalk(now, text) : keptTalk(own(now));
  };
  /** Once this is gone and the talk is over, it is known whether its words stand in the chat. */
  const settle = () => {
    const { state: now, text } = last.current;
    if (!held.current || now.phase !== 'ended') return;
    held.current.end(now.turns.length > 0 && (!now.saved || Boolean(now.unsaved)) && (text === undefined || Boolean(text.trim())));
    held.current = undefined;
  };
  const [read, setRead] = useState(false);
  /** Once it is over: what Gemini said can rest on what was deleted, so only the person's own words stay, also on screen. */
  const show = (next: CallState) => {
    const ends = next.phase === 'ended' && last.current.state.phase !== 'ended';
    const refused = next.reason === 'changed' && last.current.state.phase !== 'ended';
    last.current = { ...last.current, state: next };
    if (next.phase === 'ended' && (refused || erased.current !== erasures())) {
      erased.current = erasures();
      last.current = { state: own(next) };
    }
    if (ends) setRead(next.reason === 'hidden' && Boolean(reader.current() ?? keptPlayer.current()));
    setState(last.current.state);
    held.current?.update(item());
    settle();
  };
  const deletions = useErasures();
  useEffect(() => { show(last.current.state); }, [deletions]);
  const [left, setLeft] = useState(0);
  const [wanted, setWanted] = useState(() => voicePreferences().talk === 'natural');
  const call = useRef<VoiceCall | null>(null);
  const level = useRef<HTMLDivElement>(null);
  /** The messages that were there before it, and the last time the chat was read again for one of its own. */
  const [before, setBefore] = useState<ReadonlySet<string>>(new Set<string>());
  const refreshed = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => () => {
    call.current?.stop();
    show(last.current.state);
    if (last.current.state.phase === 'idle') return;
    held.current = onHold(item());
    settle();
  }, []);
  const { endsAt, phase } = state;
  useEffect(() => {
    if (!endsAt || phase !== 'live') return;
    const tick = () => setLeft(Math.max(0, (endsAt - Date.now()) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [endsAt, phase]);

  const on = records.data?.on === true;
  // The choice is kept in this browser, what the person confirmed in the project.
  const natural = wanted && records.data?.natural === true && records.data.nearby;
  /** Only from the press that agrees to it. */
  const start = () => {
    // One microphone at a time.
    if (speaking()) return void toast.info(t('error.voice_busy'), { position: 'top-center' });
    const { voice, language: spoken } = voicePreferences();
    let shown = 0;
    erased.current = erasures();
    setRead(false);
    setBefore(new Set(chat?.turns.map(({ id }) => id)));
    call.current = new VoiceCall((next) => {
      show(next);
      // Also when this is gone already: the last answer is saved after that.
      if (next.saved > shown) refreshed.current = Promise.all([chatQuery(threadId).queryKey, ['chats']].map((queryKey) => client.invalidateQueries({ queryKey })));
      shown = next.saved;
    }, (value) => showLevel(level, value));
    void call.current.start({
      voice, language: spoken === 'auto' ? language : spoken, style: natural ? 'natural' : 'turns',
      // What the page shows of the chat, so the talk never reads more than the person could see here.
      ...(on && chat ? { chat: { id: threadId, observed: observedChat(chat) } } : {}),
    });
  };
  return {
    state, last, erased, left, level, chat, records, save, on, natural, read, before, refreshed, start,
    /** Something was deleted for good while it goes on. The server ends it in a moment. */
    stale: erased.current !== deletions,
    choose: (next: boolean) => { saveVoicePreferences({ talk: next ? 'natural' : 'turns' }); setWanted(next); },
    again: () => { last.current = { state: IDLE_CALL }; setState(IDLE_CALL); },
    stop: (reason?: CallState['reason']) => call.current?.stop(reason),
    mute: (muted: boolean) => call.current?.mute(muted),
    hush: () => call.current?.hush(),
  };
}
export type Talk = ReturnType<typeof useTalk>;

/** Before each talk: what goes to Google, what it costs, and whether records may be looked up. */
export function TalkStart({ talk, review, disabled = false, leave }: { talk: Talk; review: boolean; /** Something else goes on in this chat. */ disabled?: boolean; leave: () => void }) {
  const { t } = useI18n();
  const scopeLine = useScopeLine();
  const [notice, setNotice] = useState<'records' | 'nearby'>();
  const { on, natural, chat, records, save, choose, start } = talk;
  const read = () => setNotice(undefined);
  if (notice === 'records') return <RecordsNotice onDone={read} />;
  if (notice === 'nearby') return <NearbyNotice onAgreed={() => choose(true)} onDone={read} />;
  const hint = on && chat ? <>{t('talk.lookOn')} {scopeLine(chat.thread)}</> : t('talk.lookOff');
  return (
    <VoiceConsent terms={[t(on ? 'talk.sends' : 'voice.liveSends'), t(natural ? 'talk.naturalCost' : on ? 'talk.listCost' : 'voice.liveCost'), ...(natural ? [t('talk.naturalHears')] : []), t(on ? 'talk.notice.saved' : 'talk.notSaved'), t('voice.training')]} onLeave={leave}
      before={<>
        <RecordsSwitch on={on} disabled={!records.data || save.isPending} hint={hint}
          onChange={(next) => { if (next && !records.data?.agreed) setNotice('records'); else save.mutate({ on: next }); }} />
        {records.data?.natural && <RecordsSwitch label={t('talk.natural')} on={natural} hint={t('talk.naturalHint')}
          onChange={(next) => { if (next && !records.data.nearby) setNotice('nearby'); else choose(next); }} />}
        <VoiceError error={save.error ?? records.error} />
        {on && review && <p role="alert" className="text-sm">{t('talk.review')}</p>}
      </>}>
      <Button onClick={start} disabled={disabled || !records.data || save.isPending || (on && (review || !chat))}><AudioLines aria-hidden="true" />{t('voice.startTalk')}</Button>
    </VoiceConsent>
  );
}

/** What the talk cost so far. */
export function useSpent() {
  const { t, language } = useI18n();
  return (cost: number | undefined) => cost === undefined ? undefined : cost < 0.01 ? t('talk.costLittle')
    : t('talk.cost', { n: cost.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) });
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AudioLines, Mic, MicOff, PhoneOff, VolumeX } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { observedChat } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { chatQuery } from '../chat-api';
import { useI18n } from '../i18n';
import { recordsQuery, useSaveRecords } from '../lib/live-records';
import { IDLE_CALL, type CallState, VoiceCall } from '../lib/voice-call';
import { transcriptText } from '../lib/voice-transcript';
import { erasures, type HeldTalk, type KeptTalk, keptTalk, useErasures } from '../spoken';
import { saveVoicePreferences, voicePreferences } from '../voice-preferences';
import { clock, LevelBar, showLevel, VoiceConsent, VoiceDraft, VoiceError, VoiceInstead } from './voice-parts';
import { Lookups, NearbyNotice, RecordsNotice, RecordsSwitch, TalkRecord, useScopeLine } from './voice-records';

/** A spoken conversation with Gemini Live. With records it is saved in the chat, otherwise the user can keep its transcript. */
export function VoiceChat({ threadId, review, kept, room, disabled, onText, onHold, leave, done }: {
  threadId: string; review: boolean; kept?: KeptTalk; room: number; disabled: boolean; onText: (text: string) => void;
  onHold: (item: KeptTalk) => HeldTalk; leave: () => void; done: () => void;
}) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const chat = useQuery(chatQuery(threadId)).data;
  const records = useQuery(recordsQuery);
  const save = useSaveRecords();
  const scopeLine = useScopeLine();
  const [state, setState] = useState<CallState>(kept?.state ?? IDLE_CALL);
  /** The same, also after this is gone, and the transcript as the person changed it. */
  const last = useRef<{ state: CallState; text?: string }>({ state, text: kept?.text });
  const erased = useRef(erasures());
  const held = useRef<HeldTalk>(undefined);
  const own = (now: CallState): CallState => ({ ...now, lookups: [], turns: now.turns.filter((turn) => turn.role === 'user') });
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
  /** Once it is over: what Gemini said can rest on what was deleted, so only the person's own words stay, also on screen. */
  const show = (next: CallState) => {
    const refused = next.reason === 'changed' && last.current.state.phase !== 'ended';
    last.current = { ...last.current, state: next };
    if (next.phase === 'ended' && (refused || erased.current !== erasures())) {
      erased.current = erasures();
      last.current = { state: own(next) };
    }
    setState(last.current.state);
    held.current?.update(item());
    settle();
  };
  const deletions = useErasures();
  useEffect(() => { show(last.current.state); }, [deletions]);
  const [left, setLeft] = useState(0);
  const [notice, setNotice] = useState<'records' | 'nearby'>();
  const [wanted, setWanted] = useState(() => voicePreferences().talk === 'natural');
  const [source, setSource] = useState<AskSource>();
  const call = useRef<VoiceCall | null>(null);
  const level = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);

  // Closing the dialog unmounts this: the microphone, playback and connection stop with it.
  useEffect(() => () => {
    call.current?.stop();
    show(last.current.state);
    if (last.current.state.phase === 'idle') return;
    held.current = onHold(item());
    settle();
  }, []);
  const { endsAt, phase, turns, lookups, saved } = state;
  useEffect(() => {
    if (!endsAt || phase !== 'live') return;
    const tick = () => setLeft(Math.max(0, (endsAt - Date.now()) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [endsAt, phase]);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, lookups]);

  const on = records.data?.on === true;
  // The choice is kept in this browser, what the person confirmed in the project.
  const natural = wanted && records.data?.natural === true && records.data.nearby;
  const choose = (next: boolean) => { saveVoicePreferences({ talk: next ? 'natural' : 'turns' }); setWanted(next); };
  const start = () => {
    const { voice, language: spoken } = voicePreferences();
    let shown = 0;
    erased.current = erasures();
    call.current = new VoiceCall((next) => {
      show(next);
      // Also when this dialog is closed already: the last answer is saved after that.
      if (next.saved > shown) for (const queryKey of [chatQuery(threadId).queryKey, ['chats']]) void client.invalidateQueries({ queryKey });
      shown = next.saved;
    }, (value) => showLevel(level, value));
    void call.current.start({
      voice, language: spoken === 'auto' ? language : spoken, style: natural ? 'natural' : 'turns',
      // What the page shows of the chat, so the talk never reads more than the person could see here.
      ...(on && chat ? { chat: { id: threadId, observed: observedChat(chat) } } : {}),
    });
  };
  const names = { user: t('voice.you'), model: 'Gemini' };

  if (phase === 'idle') {
    const read = () => setNotice(undefined);
    if (notice === 'records') return <RecordsNotice onDone={read} />;
    if (notice === 'nearby') return <NearbyNotice onAgreed={() => choose(true)} onDone={read} />;
    const hint = on && chat ? <>{t('talk.lookOn')} {scopeLine(chat.thread.scope)}</> : t('talk.lookOff');
    return (
      <VoiceConsent terms={[t(on ? 'talk.sends' : 'voice.liveSends'), t(natural ? 'talk.naturalCost' : on ? 'talk.listCost' : 'voice.liveCost'), ...(natural ? [t('talk.naturalHears')] : []), ...(on ? [t('talk.notice.saved')] : []), t('voice.training')]} onLeave={leave}
        before={<>
          <RecordsSwitch on={on} disabled={!records.data || save.isPending} hint={hint}
            onChange={(next) => { if (next && !records.data?.agreed) setNotice('records'); else save.mutate({ on: next }); }} />
          {records.data?.natural && <RecordsSwitch label={t('talk.natural')} on={natural} hint={t('talk.naturalHint')}
            onChange={(next) => { if (next && !records.data.nearby) setNotice('nearby'); else choose(next); }} />}
          <VoiceError error={save.error ?? records.error} />
          {on && review && <p role="alert" className="text-sm">{t('talk.review')}</p>}
        </>}>
        <Button onClick={start} disabled={!records.data || save.isPending || (on && (review || !chat))}><AudioLines aria-hidden="true" />{t('voice.startTalk')}</Button>
      </VoiceConsent>
    );
  }
  if (phase === 'ended') {
    const again = <Button variant={saved && !state.unsaved ? 'outline' : 'ghost'} onClick={() => { setSource(undefined); last.current = { state: IDLE_CALL }; setState(IDLE_CALL); }}>{t('voice.newTalk')}</Button>;
    return (
      <div className="grid min-w-0 gap-4">
        {state.error ? <VoiceError error={state.error} /> : <p role="status" className="text-muted-foreground text-sm">{t(`voice.ended.${state.reason ?? 'closed'}`)}</p>}
        {saved > 0 && <p className="text-sm">{t('talk.savedHere')}</p>}
        {state.unsaved && <p role="alert" className="text-destructive text-sm">{t('talk.unsaved')}</p>}
        {turns.length && (!saved || state.unsaved)
          ? <VoiceDraft key={erased.current} room={room} initial={last.current.text ?? transcriptText(turns, names)} disabled={disabled} onEdit={(text) => { last.current.text = text; }} onAdd={(text) => { onText(text); done(); }}>{again}</VoiceDraft>
          : <DialogFooter>{again}</DialogFooter>}
      </div>
    );
  }
  const working = lookups.some((lookup) => lookup.state === 'running');
  const status = phase === 'connecting' ? 'voice.connecting' : state.away ? 'voice.away' : state.speaking ? 'voice.speaking' : state.muted ? 'voice.muted' : 'voice.listening';
  const { cost, lookupRoom } = state;
  const spent = cost === undefined ? undefined : cost < 0.01 ? t('talk.costLittle')
    : t('talk.cost', { n: cost.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) });
  return (
    <div className="grid min-w-0 gap-4" data-working>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
          <span role="status">{t(status)}</span>
          {phase === 'live' && (
            <span className="flex flex-wrap gap-x-3 text-muted-foreground tabular-nums">
              {spent && <span>{spent}</span>}
              {lookupRoom && <span>{t('talk.room', { n: Math.min(lookupRoom.lookups, lookupRoom.mostLookups), max: lookupRoom.mostLookups })}</span>}
              <span>{t('voice.left', { time: clock(left) })}</span>
            </span>
          )}
        </div>
        <VoiceInstead instead={state.instead} />
        <LevelBar ref={level} />
      </div>
      {state.saves && (
        <RecordsSwitch on={state.records} disabled={!state.records || save.isPending} hint={t(state.records ? 'talk.lookOn' : 'talk.lookEnded')} onChange={(next) => { if (!next) save.mutate({ on: false }); }} />
      )}
      <VoiceError error={save.error} />
      {source && <TalkRecord source={source} onBack={() => setSource(undefined)} />}
      <div ref={log} hidden={Boolean(source)} role="log" aria-label={t('voice.transcript')} aria-busy={working} tabIndex={0}
        className="max-h-[28dvh] min-h-32 sm:max-h-[40dvh] space-y-3 overflow-y-auto rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
        {turns.map((turn, index) => (
          <div key={turn.id}>
            <p className="font-medium text-muted-foreground text-xs">{names[turn.role]}</p>
            <p>{turn.text}</p>
            {/* Under the last thing said for that question, so the records stand below the answer they went into. */}
            {turns[index + 1]?.exchange !== turn.exchange && <Lookups items={lookups.filter(({ exchange }) => exchange === turn.exchange)} onOpen={setSource} />}
          </div>
        ))}
        {/* The words of the question can come after the lookup. */}
        <Lookups items={lookups.filter(({ exchange }) => !turns.some((turn) => turn.exchange === exchange))} onOpen={setSource} />
      </div>
      <DialogFooter>
        {state.speaking && <Button variant="ghost" onClick={() => call.current?.hush()}><VolumeX aria-hidden="true" />{t('voice.hush')}</Button>}
        <Button variant="outline" disabled={phase !== 'live'} aria-pressed={state.muted} onClick={() => call.current?.mute(!state.muted)}>
          {state.muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}{t('voice.mute')}
        </Button>
        <Button variant="destructive" onClick={() => call.current?.stop()}><PhoneOff aria-hidden="true" />{t('voice.endTalk')}</Button>
      </DialogFooter>
    </div>
  );
}

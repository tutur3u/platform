import { Mic, MicOff, PhoneOff, VolumeX } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { transcriptText } from '../lib/voice-transcript';
import type { HeldTalk, KeptTalk } from '../spoken';
import { TalkStart, useSpent, useTalk } from './talk-session';
import { clock, LevelBar, VoiceDraft, VoiceError, VoiceInstead } from './voice-parts';
import { Lookups, RecordsSwitch, TalkRecord } from './voice-records';

/** In a window, while `talkInChat` in switches.ts is off. A spoken conversation with Gemini Live. With records it is saved in the chat, otherwise the user can keep its transcript. */
export function VoiceChat({ threadId, review, kept, room, disabled, onText, onHold, leave, done }: {
  threadId: string; review: boolean; kept?: KeptTalk; room: number; disabled: boolean; onText: (text: string) => void;
  onHold: (item: KeptTalk) => HeldTalk; leave: () => void; done: () => void;
}) {
  const { t } = useI18n();
  const spentOf = useSpent();
  const talk = useTalk({ threadId, kept, onHold });
  const { state, last, erased, left, level, save } = talk;
  const { phase, turns, lookups, saved } = state;
  const [source, setSource] = useState<AskSource>();
  const log = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, lookups]);
  const names = { user: t('voice.you'), model: 'Gemini' };

  if (phase === 'idle') return <TalkStart talk={talk} review={review} leave={leave} />;
  if (phase === 'ended') {
    const again = <Button variant={saved && !state.unsaved ? 'outline' : 'ghost'} onClick={() => { setSource(undefined); talk.again(); }}>{t('voice.newTalk')}</Button>;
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
  const { lookupRoom } = state;
  const spent = spentOf(state.cost);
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
        {state.speaking && <Button variant="ghost" onClick={() => talk.hush()}><VolumeX aria-hidden="true" />{t('voice.hush')}</Button>}
        <Button variant="outline" disabled={phase !== 'live'} aria-pressed={state.muted} onClick={() => talk.mute(!state.muted)}>
          {state.muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}{t('voice.mute')}
        </Button>
        <Button variant="destructive" onClick={() => talk.stop()}><PhoneOff aria-hidden="true" />{t('voice.endTalk')}</Button>
      </DialogFooter>
    </div>
  );
}

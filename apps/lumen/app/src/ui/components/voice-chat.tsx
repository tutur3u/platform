import { AudioLines, Mic, MicOff, PhoneOff, VolumeX } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { IDLE_CALL, type CallState, VoiceCall } from '../lib/voice-call';
import { transcriptText } from '../lib/voice-transcript';
import { voicePreferences } from '../voice-preferences';
import { clock, LevelBar, showLevel, VoiceConsent, VoiceDraft, VoiceError } from './voice-parts';

/** A spoken conversation with Gemini Live, with a transcript the user can keep. */
export function VoiceChat({ room, disabled, onText, close }: { room: number; disabled: boolean; onText: (text: string) => void; close: () => void }) {
  const { t, language } = useI18n();
  const [state, setState] = useState<CallState>(IDLE_CALL);
  const [left, setLeft] = useState(0);
  const call = useRef<VoiceCall | null>(null);
  const level = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);

  // Closing the dialog unmounts this: the microphone, playback and connection stop with it.
  useEffect(() => () => call.current?.stop(), []);
  const { endsAt, phase, turns } = state;
  useEffect(() => {
    if (!endsAt || phase !== 'live') return;
    const tick = () => setLeft(Math.max(0, (endsAt - Date.now()) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [endsAt, phase]);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns]);

  const start = () => {
    const { voice, language: spoken } = voicePreferences();
    call.current = new VoiceCall(setState, (value) => showLevel(level, value));
    void call.current.start({ voice, language: spoken === 'auto' ? language : spoken });
  };
  const names = { user: t('voice.you'), model: 'Gemini' };

  if (phase === 'idle') {
    return (
      <VoiceConsent terms={[t('voice.liveSends'), t('voice.liveCost'), t('voice.training')]} onLeave={close}>
        <Button onClick={start}><AudioLines aria-hidden="true" />{t('voice.startTalk')}</Button>
      </VoiceConsent>
    );
  }
  if (phase === 'ended') {
    return (
      <div className="grid min-w-0 gap-4">
        {state.error ? <VoiceError error={state.error} /> : <p role="status" className="text-muted-foreground text-sm">{t(`voice.ended.${state.reason ?? 'closed'}`)}</p>}
        {turns.length
          ? <VoiceDraft room={room} initial={transcriptText(turns, names)} disabled={disabled} onAdd={(text) => { onText(text); close(); }}>
              <Button variant="ghost" onClick={() => setState(IDLE_CALL)}>{t('voice.newTalk')}</Button>
            </VoiceDraft>
          : <DialogFooter><Button variant="outline" onClick={() => setState(IDLE_CALL)}>{t('voice.newTalk')}</Button></DialogFooter>}
      </div>
    );
  }
  const status = phase === 'connecting' ? 'voice.connecting' : state.speaking ? 'voice.speaking' : state.muted ? 'voice.muted' : 'voice.listening';
  return (
    <div className="grid min-w-0 gap-4" data-working>
      <div className="grid gap-2">
        <p className="flex items-center justify-between gap-3 text-sm">
          <span role="status">{t(status)}</span>
          {phase === 'live' && <span className="text-muted-foreground tabular-nums">{t('voice.left', { time: clock(left) })}</span>}
        </p>
        <LevelBar ref={level} />
      </div>
      <div ref={log} role="log" aria-label={t('voice.transcript')} tabIndex={0}
        className="max-h-[40dvh] min-h-32 space-y-3 overflow-y-auto rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
        {turns.map((turn) => (
          <div key={turn.id}>
            <p className="font-medium text-muted-foreground text-xs">{names[turn.role]}</p>
            <p>{turn.text}</p>
          </div>
        ))}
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

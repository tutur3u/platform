import { Mic, Square, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useEffect, useRef, useState } from 'react';
import { speechModel } from '../../voice/local-catalog';
import { AUDIO_TYPES, DICTATION_MAX_MS } from '../../voice/types';
import { api, ApiError } from '../api';
import { useI18n } from '../i18n';
import type { Instead } from '../lib/microphones';
import { type Clip, clipData, clipFromFile, localClip, type Recording, startRecording } from '../lib/voice-recording';
import type { Kept } from '../spoken';
import { type Dictation, voicePreferences } from '../voice-preferences';
import { useLocalSpeech } from '../voice-local-api';
import { VoiceDownload } from './voice-download';
import { clock, LevelBar, showLevel, VoiceConsent, VoiceDraft, VoiceError, VoiceInstead, VoiceLocalTerms } from './voice-parts';

type Step =
  | { name: 'start' }
  | { name: 'opening'; instead?: Instead }
  | { name: 'recording'; since: number; instead?: Instead }
  | { name: 'clip' | 'sending'; clip: Clip }
  | { name: 'draft'; text: string };

const ACCEPT = [...Object.keys(AUDIO_TYPES).map((extension) => `.${extension}`), 'audio/*'].join(',');

/**
 * Record or choose audio, turn it into text with the model chosen in Settings, then edit the
 * text. A model on this Mac that is missing or fails says so: only the person can turn to Google.
 */
export function VoiceDictation({ kept, room, disabled, onText, onKeep, onReady, leave, done }: {
  kept?: Extract<Kept, { mode: 'dictate' }>; room: number; disabled: boolean; onText: (text: string) => void;
  onKeep: (item: Kept) => void; leave: () => void; done: () => void;
  /** The model that was asked for here is on this Mac now. */
  onReady: () => void;
}) {
  const { t } = useI18n();
  const [step, show] = useState<Step>(kept?.clip ? { name: 'clip', clip: kept.clip } : kept?.text ? { name: 'draft', text: kept.text } : { name: 'start' });
  /** The same, also after this is gone. */
  const last = useRef({ step, engine: undefined as Dictation | undefined });
  const setStep = (next: Step) => { last.current.step = next; show(next); };
  const [error, setError] = useState<unknown>();
  const [seconds, setSeconds] = useState(0);
  const [engine, setEngine] = useState<Dictation>(() => kept?.engine ?? voicePreferences().dictation);
  last.current.engine = engine;
  const speech = useLocalSpeech();
  const local = speechModel(engine);
  // Unknown until the first answer. The server checks again whatever the page believes.
  const absent = !!local && speech.status.data?.supported === false;
  const missing = local && speech.status.data?.models.find((model) => model.id === local.id)?.downloaded === false;
  // Dictating itself needs no window, so this one goes once the model it asked for is here.
  const asking = useRef(false);
  useEffect(() => {
    if (asking.current && local && missing === false && step.name === 'start') onReady();
    asking.current = Boolean(missing) && !absent && step.name === 'start';
  });
  const useGoogle = () => { setEngine('cloud'); setError(undefined); };
  const recording = useRef<Recording | null>(null);
  const request = useRef<AbortController | null>(null);
  const level = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);

  // Closing the dialog unmounts this: the microphone and any request stop with it.
  useEffect(() => () => {
    // What was said until now comes back at once, as a recording that is not sent.
    recording.current?.stop();
    request.current?.abort();
    const { step: at, engine: chosen } = last.current;
    if (at.name === 'clip' || at.name === 'sending') onKeep({ mode: 'dictate', engine: chosen!, clip: at.clip });
    else if (at.name === 'draft' && at.text.trim()) onKeep({ mode: 'dictate', engine: chosen!, text: at.text });
  }, []);
  const since = step.name === 'recording' ? step.since : 0;
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setSeconds((Date.now() - since) / 1000), 500);
    return () => clearInterval(timer);
  }, [since]);

  const restart = () => {
    recording.current?.discard();
    request.current?.abort();
    setStep({ name: 'start' });
    setError(undefined);
  };
  const record = () => {
    setError(undefined);
    setSeconds(0);
    setStep({ name: 'opening' });
    let instead: Instead | undefined;
    recording.current = startRecording({
      onInstead: (other) => { instead = other; setStep({ name: 'opening', instead }); },
      onStart: () => setStep({ name: 'recording', since: Date.now(), instead }),
      onLevel: (value) => showLevel(level, value),
      onClip: (clip) => setStep({ name: 'clip', clip }),
      onError: (failure) => { setStep({ name: 'start' }); setError(failure); },
    });
  };
  const send = async (chosen: Clip) => {
    let clip = chosen;
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setStep({ name: 'sending', clip });
    try {
      const { style, language } = voicePreferences();
      const audio = await clipData(local ? await localClip(clip) : clip);
      controller.signal.throwIfAborted();
      // Also after Cancel or leaving: it can have arrived.
      if (!local) setStep({ name: 'sending', clip: clip = { ...clip, sent: true } });
      const { text } = local
        ? await api<{ text: string }>('/api/voice/local/transcribe', { method: 'POST', signal: controller.signal, body: { model: local.id, audio, style, language } })
        : await api<{ text: string }>('/api/voice/transcribe', {
          method: 'POST', signal: controller.signal, body: { consent: true, audio, mime: clip.mime, style, language },
        });
      if (!controller.signal.aborted) setStep({ name: 'draft', text });
    } catch (failure) {
      // Cancelled by the user, who keeps the recording unless the dialog closed.
      if (request.current !== controller) return;
      if (last.current.step.name === 'sending') setStep({ name: 'clip', clip });
      if (!controller.signal.aborted) setError(failure);
    }
  };

  const cloudTerms = [t('voice.dictateLocal'), t('voice.transcribeCost'), t('voice.training')];
  const sources = (
    <>
      <Button variant="outline" onClick={() => file.current?.click()}><Upload aria-hidden="true" />{t('voice.chooseFile')}</Button>
      <Button onClick={record}><Mic aria-hidden="true" />{t('voice.record')}</Button>
      <input ref={file} type="file" accept={ACCEPT} className="hidden" aria-label={t('voice.chooseFile')} onChange={(event) => {
        const chosen = event.target.files?.[0];
        event.target.value = '';
        if (!chosen) return;
        try {
          setStep({ name: 'clip', clip: clipFromFile(chosen) });
          setError(undefined);
        } catch (failure) { setError(failure); }
      }} />
    </>
  );
  const localFailed = local && error instanceof ApiError && error.code.startsWith('voice_local_');
  return (
    <div className="grid min-w-0 gap-4">
      <VoiceError error={error} />
      {step.name === 'start' && (local
        ? missing && !absent ? <VoiceDownload chosen={local.id} onChoose={setEngine} onGoogle={useGoogle} />
          : <VoiceLocalTerms model={local.name} absent={absent} onGoogle={useGoogle}>{sources}</VoiceLocalTerms>
        : <VoiceConsent terms={cloudTerms} onLeave={leave}>{sources}</VoiceConsent>)}
      {(step.name === 'opening' || step.name === 'recording') && (
        <>
          <div className="grid gap-2">
            <p className="flex items-center justify-between gap-3 text-sm">
              <span role="status">{t(step.name === 'opening' ? 'voice.opening' : 'voice.recording')}</span>
              <span className="text-muted-foreground tabular-nums">{clock(seconds)} / {clock(DICTATION_MAX_MS / 1000)}</span>
            </p>
            <VoiceInstead instead={step.instead} />
            <LevelBar ref={level} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={restart}>{t('voice.discard')}</Button>
            <Button disabled={step.name === 'opening'} onClick={() => recording.current?.stop()}><Square aria-hidden="true" />{t('voice.stopRecording')}</Button>
          </DialogFooter>
        </>
      )}
      {(step.name === 'clip' || step.name === 'sending') && (
        <>
          <div className="min-w-0 rounded-lg border p-3 text-sm">
            <p className="truncate font-medium" title={step.clip.name}>{step.clip.name ?? t('voice.recorded', { time: clock(step.clip.seconds ?? 0) })}</p>
            <p role="status" className="text-muted-foreground">{t(step.name === 'sending' ? 'voice.transcribing' : local ? 'voice.readyLocal' : step.clip.sent ? 'voice.maybeSent' : 'voice.notSent')}</p>
          </div>
          {step.name === 'sending'
            ? <DialogFooter><Button variant="outline" onClick={() => request.current?.abort()}>{t('app.cancel')}</Button></DialogFooter>
            : local
              ? (
                <DialogFooter>
                  <Button variant="outline" onClick={restart}>{t('voice.discard')}</Button>
                  {localFailed && <Button variant="outline" onClick={useGoogle}>{t('voice.useGoogleOnce')}</Button>}
                  <Button onClick={() => void send(step.clip)}>{t('voice.transcribeHere')}</Button>
                </DialogFooter>
              )
              : (
                // Reached after a model on this Mac failed too, so what Google gets is said here again.
                <VoiceConsent terms={cloudTerms} onLeave={leave}>
                  <Button variant="outline" onClick={restart}>{t('voice.discard')}</Button>
                  <Button onClick={() => void send(step.clip)}>{t('voice.send')}</Button>
                </VoiceConsent>
              )}
        </>
      )}
      {step.name === 'draft' && (
        <VoiceDraft room={room} initial={step.text} disabled={disabled} onEdit={(text) => { last.current.step = { name: 'draft', text }; }} onAdd={(text) => { onText(text); done(); }}>
          <Button variant="ghost" onClick={restart}>{t('voice.discard')}</Button>
        </VoiceDraft>
      )}
    </div>
  );
}

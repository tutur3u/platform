import { Mic, Square, Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { useEffect, useRef, useState } from 'react';
import { AUDIO_TYPES, DICTATION_MAX_MS } from '../../voice/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { type Clip, clipData, clipFromFile, type Recording, startRecording } from '../lib/voice-recording';
import { voicePreferences } from '../voice-preferences';
import { clock, LevelBar, showLevel, VoiceConsent, VoiceDraft, VoiceError } from './voice-parts';

type Step =
  | { name: 'start' | 'opening' }
  | { name: 'recording'; since: number }
  | { name: 'clip' | 'sending'; clip: Clip }
  | { name: 'draft'; text: string };

const ACCEPT = [...Object.keys(AUDIO_TYPES).map((extension) => `.${extension}`), 'audio/*'].join(',');

/** Record or choose audio, send it to Gemini Transcribe, then edit the text it returns. */
export function VoiceDictation({ room, disabled, onText, close }: { room: number; disabled: boolean; onText: (text: string) => void; close: () => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>({ name: 'start' });
  const [error, setError] = useState<unknown>();
  const [seconds, setSeconds] = useState(0);
  const recording = useRef<Recording | null>(null);
  const request = useRef<AbortController | null>(null);
  const level = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);

  // Closing the dialog unmounts this: the microphone and any request stop with it.
  useEffect(() => () => {
    recording.current?.discard();
    request.current?.abort();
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
    recording.current = startRecording({
      onStart: () => setStep({ name: 'recording', since: Date.now() }),
      onLevel: (value) => showLevel(level, value),
      onClip: (clip) => setStep({ name: 'clip', clip }),
      onError: (failure) => { setStep({ name: 'start' }); setError(failure); },
    });
  };
  const send = async (clip: Clip) => {
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setStep({ name: 'sending', clip });
    try {
      const { style, language } = voicePreferences();
      const audio = await clipData(clip);
      controller.signal.throwIfAborted();
      const { text } = await api<{ text: string }>('/api/voice/transcribe', {
        method: 'POST', signal: controller.signal, body: { consent: true, audio, mime: clip.mime, style, language },
      });
      if (!controller.signal.aborted) setStep({ name: 'draft', text });
    } catch (failure) {
      // Cancelled by the user, who keeps the recording unless the dialog closed.
      if (request.current !== controller) return;
      setStep((current) => (current.name === 'sending' ? { name: 'clip', clip } : current));
      if (!controller.signal.aborted) setError(failure);
    }
  };

  return (
    <div className="grid min-w-0 gap-4">
      <VoiceError error={error} />
      {step.name === 'start' && (
        <VoiceConsent terms={[t('voice.dictateLocal'), t('voice.transcribeCost'), t('voice.training')]} onLeave={close}>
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
        </VoiceConsent>
      )}
      {(step.name === 'opening' || step.name === 'recording') && (
        <>
          <div className="grid gap-2">
            <p className="flex items-center justify-between gap-3 text-sm">
              <span role="status">{t(step.name === 'opening' ? 'voice.opening' : 'voice.recording')}</span>
              <span className="text-muted-foreground tabular-nums">{clock(seconds)} / {clock(DICTATION_MAX_MS / 1000)}</span>
            </p>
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
            <p role="status" className="text-muted-foreground">{t(step.name === 'sending' ? 'voice.transcribing' : 'voice.notSent')}</p>
          </div>
          <DialogFooter>
            {step.name === 'sending'
              ? <Button variant="outline" onClick={() => request.current?.abort()}>{t('app.cancel')}</Button>
              : <>
                <Button variant="outline" onClick={restart}>{t('voice.discard')}</Button>
                <Button onClick={() => void send(step.clip)}>{t('voice.send')}</Button>
              </>}
          </DialogFooter>
        </>
      )}
      {step.name === 'draft' && (
        <VoiceDraft room={room} initial={step.text} disabled={disabled} onAdd={(text) => { onText(text); close(); }}>
          <Button variant="ghost" onClick={restart}>{t('voice.discard')}</Button>
        </VoiceDraft>
      )}
    </div>
  );
}

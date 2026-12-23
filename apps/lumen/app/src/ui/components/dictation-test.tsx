import { Mic, Square, Volume2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { SpeechModelId } from '../../voice/local-catalog';
import { useI18n } from '../i18n';
import { type SpeechTest, speechTest } from '../lib/speech-test';
import { useCanRead } from '../read-aloud-api';
import { VOICE_LOCAL } from '../voice-local-api';
import { voicePreferences } from '../voice-preferences';
import { LevelBar, showLevel, VoiceError, VoiceInstead } from './voice-parts';

/** Tries one model, in its row. The microphone opens at Speak and is closed when this leaves the page. */
export function DictationTest({ model, onClose }: { model: SpeechModelId; onClose: () => void }) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const canRead = useCanRead();
  const [state, setState] = useState<SpeechTest>();
  const level = useRef<HTMLDivElement>(null);
  const running = useRef<ReturnType<typeof speechTest> | undefined>(undefined);
  useEffect(() => () => running.current?.end(), []);
  const begin = () => {
    running.current?.end();
    running.current = speechTest(model, (next) => {
      setState(next);
      // The row above shows how fast it was.
      if (next.name === 'done') void client.invalidateQueries({ queryKey: VOICE_LOCAL });
    }, (value) => showLevel(level, value));
    return running.current;
  };
  const listening = state?.name === 'opening' || state?.name === 'recording';
  const spoken = voicePreferences().language;
  return (
    <div className="mt-3 grid gap-3 rounded-lg bg-muted/50 p-3 text-sm" data-dictation-test={state?.name ?? 'start'}>
      <div role="status" className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
        {!state && <p className="text-muted-foreground">{t('dictation.testHelp')}</p>}
        {state?.name === 'opening' && <p>{t('voice.opening')}</p>}
        {state?.name === 'recording' && <p>{t('voice.testSpeak')}</p>}
        {state?.name === 'writing' && <p>{t('voice.writing')}</p>}
        {state?.name === 'done' && <>
          {state.sample && <p className="text-muted-foreground">{t('dictation.testRead', { text: state.sample })}</p>}
          <p className="font-medium">{t('dictation.testHeard', { text: state.text })}</p>
        </>}
      </div>
      {state?.name === 'failed' && <VoiceError error={state.error} />}
      {listening && <VoiceInstead instead={state.instead} />}
      {listening && <LevelBar ref={level} />}
      <div className="flex flex-wrap items-center gap-2">
        {listening
          ? <Button size="sm" onClick={() => { if (state.name === 'recording') running.current?.stop(); else { running.current?.end(); setState(undefined); } }}>
            <Square aria-hidden="true" />{t('voice.stopRecording')}
          </Button>
          : <>
            <Button size="sm" disabled={state?.name === 'writing'} onClick={() => begin().speak()}><Mic aria-hidden="true" />{t('dictation.testSpeak')}</Button>
            {canRead && <Button size="sm" variant="secondary" disabled={state?.name === 'writing'} onClick={() => void begin().sample(spoken === 'auto' ? language : spoken)}>
              <Volume2 aria-hidden="true" />{t('dictation.testSample')}
            </Button>}
          </>}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}><X aria-hidden="true" />{t('dictation.testClose')}</Button>
      </div>
    </div>
  );
}

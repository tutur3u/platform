import { ExternalLink, Mic, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { checkMicrophone } from '../lib/microphone-check';
import type { Instead } from '../lib/microphones';
import { SettingsRow } from './settings-section';
import { LevelBar, showLevel, VoiceError, VoiceInstead } from './voice-parts';

/** Shows whether the microphone hears something, for ten seconds. Nothing is recorded. It ends when something else on the page is `tested`. */
export function MicrophoneTest({ tested, onStart, onEnd }: { tested: boolean; onStart: () => void; onEnd: () => void }) {
  const { t } = useI18n();
  const [on, setOn] = useState(false);
  const [heard, setHeard] = useState<boolean>();
  const [error, setError] = useState<unknown>();
  const [instead, setInstead] = useState<Instead>();
  const level = useRef<HTMLDivElement>(null);
  const end = useRef<(() => void) | undefined>(undefined);
  // Leaving Settings closes the microphone.
  useEffect(() => () => end.current?.(), []);
  useEffect(() => { if (!tested) end.current?.(); }, [tested]);
  const start = () => {
    onStart();
    setError(undefined);
    setHeard(undefined);
    setInstead(undefined);
    setOn(true);
    end.current = checkMicrophone({
      onInstead: setInstead,
      onLevel: (value) => showLevel(level, value),
      onHeard: () => setHeard(true),
      onEnd: (result) => { end.current = undefined; onEnd(); setOn(false); setError(result.error); if (result.heard === false) setHeard(false); },
    });
  };
  return (
    <SettingsRow label={t('voice.test')} hint={<>
      <span role="status">{t(heard === undefined ? on ? 'voice.testSpeak' : 'voice.testHint' : heard ? 'voice.testHeard' : 'voice.testSilent')}</span>
      <VoiceInstead instead={instead} />
      <VoiceError error={error} />
    </>}>
      {on && <div className="w-28"><LevelBar ref={level} /></div>}
      <Button variant="outline" size="sm" onClick={on ? () => end.current?.() : start}>
        {on ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}{t(on ? 'voice.stopRecording' : 'voice.testStart')}
      </Button>
    </SettingsRow>
  );
}

/** Where macOS lets the person take the microphone away again. */
export function MicrophoneAccess() {
  const { t } = useI18n();
  const open = useMutation({ mutationFn: () => api('/api/voice/microphone-settings', { method: 'POST' }) });
  return (
    <SettingsRow label={t('voice.access')} hint={<>{t('voice.accessHint')}<VoiceError error={open.error} /></>}>
      <Button variant="outline" size="sm" disabled={open.isPending} onClick={() => open.mutate()}><ExternalLink aria-hidden="true" />{t('voice.accessOpen')}</Button>
    </SettingsRow>
  );
}

import type { SpeechModelId } from '../../voice/local-catalog';
import type { ReadingLanguage } from '../../voice/read-aloud';
import { api } from '../api';
import { chosenVoice } from '../reader';
import { voicePreferences } from '../voice-preferences';
import type { Instead } from './microphones';
import { type Clip, clipData, localClip, type Recording, startRecording } from './voice-recording';

/** A test needs a sentence, not a speech, so it ends by itself even when nobody presses Stop. */
export const TEST_MS = 15_000;
/** Invented, with a number and a time, which speech models like to get wrong. */
export const SAMPLES: Record<ReadingLanguage, string> = {
  en: 'The blue boat leaves at half past seven with twelve boxes of tea.',
  vi: 'Chiếc thuyền xanh rời bến lúc bảy giờ rưỡi với mười hai thùng trà.',
};

export type SpeechTest =
  | { name: 'opening' | 'recording'; instead?: Instead }
  | { name: 'writing' }
  /** `sample`: what was read to the model. Missing when the person spoke. */
  | { name: 'done'; text: string; sample?: string }
  | { name: 'failed'; error: unknown };

/**
 * One try of a model on this Mac: speak, or let a voice of this Mac read a sentence to it, and see the words.
 * It only knows the local route. The recording is dropped with the try and never offered to Google.
 */
export function speechTest(model: SpeechModelId, onChange: (state: SpeechTest) => void, onLevel: (level: number) => void, time = TEST_MS) {
  const controller = new AbortController();
  const { signal } = controller;
  let recording: Recording | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (state: SpeechTest) => { if (!signal.aborted) onChange(state); };
  const write = async (make: () => Clip | Promise<Clip>, sample?: string) => {
    clearTimeout(timer);
    set({ name: 'writing' });
    try {
      const audio = await clipData(await make());
      signal.throwIfAborted();
      const { style, language } = voicePreferences();
      const { text } = await api<{ text: string }>('/api/voice/local/transcribe', { method: 'POST', signal, body: { model, audio, style, language } });
      set({ name: 'done', text, sample });
    } catch (error) {
      set({ name: 'failed', error });
    }
  };
  return {
    /** Only after a press: this opens the microphone. */
    speak() {
      let instead: Instead | undefined;
      set({ name: 'opening' });
      recording = startRecording({
        onInstead: (other) => { instead = other; set({ name: 'opening', instead }); },
        onStart: () => { set({ name: 'recording', ...(instead ? { instead } : {}) }); timer = setTimeout(() => recording?.stop(), time); },
        onLevel,
        onClip: (clip) => void write(() => clip),
        onError: (error) => { clearTimeout(timer); set({ name: 'failed', error }); },
      });
    },
    /** Opens no microphone and plays nothing. */
    sample(language: ReadingLanguage) {
      const text = SAMPLES[language];
      return write(async () => {
        const { audio } = await api<{ audio: string }>('/api/voice/read', { method: 'POST', signal, body: { text, language, voice: chosenVoice(language) } });
        return localClip({ audio: new Blob([Uint8Array.from(atob(audio), (letter) => letter.charCodeAt(0))]), mime: 'audio/wav', name: 'sample.wav' });
      }, text);
    },
    stop() { recording?.stop(); },
    /** Closes the microphone and ends the engine's work. Nothing is reported after this. */
    end() {
      controller.abort();
      clearTimeout(timer);
      recording?.discard();
    },
  };
}

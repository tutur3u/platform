import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api';
import { readPreference, writePreference } from '../preferences';

const KEY = 'lumen.voice.microphone';
export interface MicrophoneChoice { id: string; name: string }

/** The microphone the person chose, or nothing for the one macOS uses. */
export function chosenMicrophone(): MicrophoneChoice | undefined {
  try {
    const { id, name } = JSON.parse(readPreference(KEY) || 'null') ?? {};
    return typeof id === 'string' && id && typeof name === 'string' ? { id, name } : undefined;
  } catch {
    return undefined;
  }
}
export const chooseMicrophone = (choice?: MicrophoneChoice) => writePreference(KEY, choice ? JSON.stringify({ id: choice.id, name: choice.name }) : '');

/** Opens nothing. Browsers give names only once the microphone was allowed, so the list is empty before that. */
async function connected(): Promise<(MicrophoneChoice & { group?: string })[]> {
  const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
  // `default` is another name for one of the others.
  return devices.filter(({ kind, deviceId, label }) => kind === 'audioinput' && label && deviceId && deviceId !== 'default' && deviceId !== 'communications')
    .map(({ deviceId, label, groupId }) => ({ id: deviceId, name: label, group: groupId }));
}

/**
 * What a connected microphone is called here now. A browser gives it another id for each address of Lumen, and the Mac app
 * has a new address at every start, so the name counts too, unless two have the same.
 */
export function idNow(list: readonly MicrophoneChoice[], choice?: MicrophoneChoice) {
  if (!choice) return undefined;
  const named = list.filter(({ name }) => name === choice.name);
  return list.find(({ id }) => id === choice.id)?.id ?? (named.length === 1 ? named[0]!.id : undefined);
}

/** The chosen microphone did not open, and another one did. `used` is empty when the browser does not name it. */
export interface Instead { wanted: string; used: string }

const SOUND = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
/** `exact`: Chrome takes `ideal` for a microphone as no wish at all, and opens the usual one without a word. */
const request = (id?: string) => navigator.mediaDevices.getUserMedia({ audio: { ...SOUND, ...(id ? { deviceId: { exact: id } } : {}) } });
const refused = (error: unknown) => error instanceof Error && ['NotAllowedError', 'SecurityError'].includes(error.name);

/** Opens the chosen microphone. When that is not possible, the one macOS uses, together with what has to be said about it. */
export async function openChosen(signal: AbortSignal): Promise<{ stream: MediaStream; instead?: Instead }> {
  const choice = chosenMicrophone();
  const stay = () => { if (signal.aborted) throw new ApiError('cancelled'); };
  /** From the moment one is open it closes with the signal, also while something is still looked up here. */
  const ask = async (id?: string) => {
    const stream = await request(id);
    const close = () => { for (const track of stream.getTracks()) track.stop(); };
    if (signal.aborted) close();
    else signal.addEventListener('abort', close, { once: true });
    stay();
    return stream;
  };
  if (!choice) return { stream: await ask() };
  const tried = idNow(await connected(), choice) ?? choice.id;
  stay();
  try {
    return { stream: await ask(tried) };
  } catch (error) {
    stay();
    if (refused(error)) throw error;
  }
  const stream = await ask().catch((error) => {
    // The Mac app allows one microphone for each press, and the chosen one can have used that up.
    throw refused(error) ? new ApiError('voice_mic_chosen') : error;
  });
  // Now that one is open, the browser gives names and today's ids.
  const list = await connected();
  stay();
  const track = stream.getAudioTracks()[0];
  const { deviceId, groupId } = track?.getSettings?.() ?? {};
  // The usual one has an id of its own, `default`, and shares its group with the real one.
  const same = list.filter(({ group }) => group && group === groupId);
  const used = list.find(({ id }) => id === deviceId) ?? (same.length === 1 ? same[0] : undefined);
  const now = idNow(list, choice);
  if (now && now === used?.id) return { stream };
  if (now && now !== tried) {
    const own = await ask(now).catch(() => undefined);
    stay();
    if (own) {
      for (const open of stream.getTracks()) open.stop();
      return { stream: own };
    }
  }
  return { stream, instead: { wanted: choice.name, used: used?.name ?? track?.label?.replace(/^Default - /, '') ?? '' } };
}

export function useMicrophones() {
  const [list, setList] = useState<MicrophoneChoice[]>([]);
  const look = useCallback(() => void connected().then(setList), []);
  useEffect(() => {
    look();
    navigator.mediaDevices?.addEventListener?.('devicechange', look);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', look);
  }, [look]);
  return { list, look };
}

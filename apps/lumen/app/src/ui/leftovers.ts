import { useEffect, useSyncExternalStore } from 'react';
import { SWITCHES } from '../switches';
import { SPEECH_MODELS } from '../voice/local-catalog';
import { type Leftover, TRANSCRIBE_MODEL } from '../voice/types';
import { recordedClip } from './lib/voice-recording';
import { dropTake, leftTakes, offeredTake, Take } from './lib/voice-take';
import { askGoogle, recall } from './spoken';
import { voicePreferences } from './voice-preferences';

/** Recordings that Lumen or its window could not finish the last time. Asked for once, when the first chat opens. */
let found: readonly Leftover[] = [];
let asked = false;
const listeners = new Set<() => void>();
function put(next: readonly Leftover[]) {
  found = next;
  for (const listener of [...listeners]) listener();
}

async function ask() {
  if (asked || !SWITCHES.voiceKeep) return;
  asked = true;
  try {
    const { left, later } = await leftTakes();
    put(left);
    // Another window has one now. Should that window end, it is offered here.
    if (later) setTimeout(() => { asked = false; void ask(); }, later);
  } catch {
    // Without an answer there is nothing to offer. The next start asks again.
  }
}

export function useLeftovers() {
  useEffect(() => { void ask(); }, []);
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => found);
}

/** After recordings were deleted in Settings, only these are left to offer. */
export function stillLeft(waiting?: readonly Leftover[]) {
  if (waiting) put(found.filter(({ id }) => waiting.some((item) => item.id === id)));
}

/** It stands on the page, so it was offered. */
export const offered = ({ id }: Leftover) => void offeredTake(id).catch(() => {});

/** Its words go to this chat. */
export function takeBack(chat: string, left: Leftover) {
  const { dictation } = voicePreferences();
  const drop = () => put(found.filter((item) => item !== left));
  if (dictation === 'cloud' && SWITCHES.voiceKeep) {
    drop();
    return askGoogle(chat, recordedClip({ take: new Take(TRANSCRIBE_MODEL, left), seconds: left.seconds }));
  }
  const model = dictation === 'cloud' ? SPEECH_MODELS[0].id : dictation;
  if (recall(chat, model, { take: new Take(model, left), seconds: left.seconds })) drop();
}

export function dropLeftover(left: Leftover) {
  put(found.filter((item) => item !== left));
  // Another window can have taken it back in the meantime. Then nothing is deleted.
  void dropTake(left.id).catch(() => {});
}

import type { TalkUsage } from '../voice/live-wire';

/** Google's list prices for `gemini-live-1` in US dollars per million tokens, read on 23 December 2026. */
export const PRICES = { textIn: 0.75, audioIn: 3, cachedText: 0.0375, cachedAudio: 0.15, textOut: 4.5, audioOut: 12 } as const;

/** The same for `gemini-live-duplex-1`, which is paid by the minute, silence included, and for its thinking. */
export const NATURAL_PRICES = { minute: 0.09, in: 1.5, cached: 0.075, out: 7.5 } as const;

/** Google does not write down whether sound counts among these tokens, so all of them are counted: rather a little too much than too little. */
export function naturalCost(ms: number, { textIn, audioIn, cachedText, cachedAudio, textOut, audioOut }: TalkUsage) {
  const all = textIn + audioIn;
  const cached = Math.min(cachedText + cachedAudio, all);
  return ms / 60_000 * NATURAL_PRICES.minute + ((all - cached) * NATURAL_PRICES.in + cached * NATURAL_PRICES.cached + (textOut + audioOut) * NATURAL_PRICES.out) / 1e6;
}

/** Google counts 25 tokens for a second of sound. */
const SOUND = 25;
/**
 * What one more reply used, when Google does not say it. All that was heard, said and sent before is read and paid again
 * for each reply. Silence counts as sound here, so this is rather too much than too little.
 */
export const guessedUse = ({ heard, said, before, chars }: { /** Seconds of sound. */ heard: number; said: number; /** Said by the replies before this one. */ before: number; /** Of text sent to Gemini. */ chars: number }): TalkUsage =>
  ({ textIn: Math.ceil(chars / 3), audioIn: Math.ceil((heard + before) * SOUND), cachedText: 0, cachedAudio: 0, textOut: 0, audioOut: Math.ceil((said - before) * SOUND) });

/** What a talk cost so far. Tokens Google had kept cost less, and are part of those that went in. */
export function talkCost(usage: TalkUsage) {
  const cachedText = Math.min(usage.cachedText, usage.textIn);
  const cachedAudio = Math.min(usage.cachedAudio, usage.audioIn);
  return ((usage.textIn - cachedText) * PRICES.textIn + cachedText * PRICES.cachedText
    + (usage.audioIn - cachedAudio) * PRICES.audioIn + cachedAudio * PRICES.cachedAudio
    + usage.textOut * PRICES.textOut + usage.audioOut * PRICES.audioOut) / 1e6;
}

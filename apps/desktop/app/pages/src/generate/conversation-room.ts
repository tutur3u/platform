import { PICTURE_TOKENS } from '../chat-files/told';
import { type ContextRoom, estimateTokens, roomForNotes } from '../local-ai/context-room';
import type { AskBudget } from './ask-context';
import type { ModelPicture } from './types';
import { type Conversation, NUMBERS } from './conversation';

/** Tokens for Lumen's own instructions, and the person's for this model. */
const ASK_OVERHEAD = 1_500;
/** Characters of a conversation before it is shortened, and of the short form, for a model that names no limit. */
const LONG = { most: 120_000, short: 24_000 } as const;
/** The same as parts of what a local model's window leaves: what new records need, and what the short form may take. */
const PART = { fresh: 0.3, short: 0.5 } as const;
/** Tokens that are enough for the new records of one question, however large the window is. */
const FRESH = 5_000;
/** Numbers that are kept free for the next question. */
const NUMBERS_LEFT = 250;

type Sized = Pick<ModelPicture, 'tokens'>;
/** What the pictures of this question take, at most half of the room. The last ones give way first, and the model is told about each. */
function takenBy(pictures: Map<string, Sized> | undefined, space: number) {
  const size = () => [...pictures?.values() ?? []].reduce((sum, { tokens = PICTURE_TOKENS }) => sum + tokens, 0);
  while (pictures?.size && size() > space / 2) pictures.delete([...pictures.keys()].at(-1)!);
  return size();
}

/** The same for a model that gets every question with its own records: the oldest go first, once they take more than half. */
export function fitPlain(talk: Conversation, room: ContextRoom | null | undefined, always: readonly string[], pictures?: Map<string, Sized>): { contextTokens?: number; budget?: AskBudget } {
  if (!room) return {};
  const space = roomForNotes(room, always) - ASK_OVERHEAD;
  const taken = takenBy(pictures, space);
  const left = () => roomForNotes(room, [...always, ...talk.texts]) - ASK_OVERHEAD - taken;
  const whole = space - taken;
  while (talk.said.length && left() < whole / 2) talk.drop();
  const most = Math.max(0, left());
  const perCharacter = most / room.chars;
  return { contextTokens: room.tokens, budget: { most, size: (line) => Math.max(estimateTokens(line), line.length * perCharacter) } };
}

/**
 * Makes room for one more question. Shortening breaks what a provider or a local model keeps of the conversation, so it
 * happens rarely and then in one large step. Returns what new records may take, for a model that has a limit.
 */
export function fitConversation(talk: Conversation, room: ContextRoom | null | undefined, always: readonly string[], pictures?: Map<string, Sized>): { contextTokens?: number; budget?: AskBudget } {
  const crowded = talk.unknown || talk.altered || talk.numbers > NUMBERS - NUMBERS_LEFT;
  if (!room) {
    if (crowded || talk.chars > LONG.most) talk.shorten({ most: LONG.short, size: (text) => text.length });
    return {};
  }
  const space = roomForNotes(room, always) - ASK_OVERHEAD;
  const taken = takenBy(pictures, space);
  const left = () => roomForNotes(room, [...always, ...talk.texts]) - ASK_OVERHEAD - taken;
  const whole = space - taken;
  const need = Math.min(whole * PART.fresh, FRESH);
  const shorten = crowded || (talk.chars > 0 && left() < need);
  if (shorten) talk.shorten({ most: Math.max(0, whole * PART.short), size: estimateTokens });
  // A question in a conversation leaves room for the next one, so that what was sent can stay as it is.
  const most = Math.max(0, talk.chars ? Math.min(left(), Math.max(shorten ? whole * PART.short : need, left() - need * 1.1)) : left());
  // Records are at most `chars` long too, whatever the window allows.
  const perCharacter = Math.max(0, left()) / room.chars;
  return { contextTokens: room.tokens, budget: { most, size: (line) => Math.max(estimateTokens(line), line.length * perCharacter) } };
}

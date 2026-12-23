/**
 * How much of a person's notes fits in a model's context window. Local servers do not
 * offer a token count, so this one is set a little above what Muse Glimmer 1.5 and
 * Gemma 4 counted for the same English and Vietnamese notes.
 */
export function estimateTokens(text: string) {
  let other = 0;
  for (let index = 0; index < text.length; index += 1) if (text.charCodeAt(index) > 127) other += 1;
  return Math.ceil((text.length - other) / 3.8 + other * 1.6);
}

export interface ContextRoom {
  /** The context length the model is loaded with. */
  tokens: number;
  /** The most characters of notes to send, whatever the window. */
  chars: number;
  /** Tokens kept for the reply and its reasoning. */
  reply: number;
  /** How large the file of the model is, when its server says so. */
  bytes?: number;
}

/** What a chosen context length may send, against the 40,000 characters sent otherwise. */
export const CHOSEN_CHARS = 160_000;

export function contextRoom(tokens: number, chars: number, maxTokens?: number): ContextRoom {
  return { tokens, chars, reply: Math.min(maxTokens ?? 8_192, Math.floor(tokens / 4)) };
}

/** Tokens left for notes after the reply and everything else in the request. */
export function roomForNotes(room: ContextRoom, rest: readonly string[]) {
  return room.tokens - room.reply - 256 - rest.reduce((sum, text) => sum + estimateTokens(text) + 8, 0);
}

import type { ChatTurn } from '../../chat/types';
import type { LookupRoom } from '../../voice/types';
import type { CallState } from './voice-call';

/** One question of a talk with what came back, as far as it was said. */
export interface TalkExchange { id: number; question: string; answer: string; lookups: CallState['lookups'] }

/**
 * What was said and does not stand in the chat yet, in the order it was said. `before` are the messages that were there
 * when the talk began. Lumen saves an answer word for word, so the saved message is known by it and takes its place.
 */
export function unsavedExchanges({ turns, lookups }: Pick<CallState, 'turns' | 'lookups'>, stored: readonly Pick<ChatTurn, 'id' | 'provider' | 'answer'>[], before: ReadonlySet<string>): TalkExchange[] {
  const saved = stored.filter(({ id, provider }) => !before.has(id) && provider === 'google').map(({ answer }) => answer);
  const said = (exchange: number, role: 'user' | 'model') => turns.find((turn) => turn.exchange === exchange && turn.role === role)?.text.trim() ?? '';
  const all = [...new Set([...turns, ...lookups].map(({ exchange }) => exchange))].sort((a, b) => a - b).map((id) =>
    ({ id, question: said(id, 'user'), answer: said(id, 'model'), lookups: lookups.filter(({ exchange }) => exchange === id) }));
  // A last word can reach the page after the message was saved. Whoever fits word for word goes first.
  for (const fits of [(answer: string, text: string) => answer === text, (answer: string, text: string) => answer.startsWith(text)]) {
    for (const exchange of [...all]) {
      const at = exchange.answer ? saved.findIndex((text) => fits(exchange.answer, text)) : -1;
      if (at < 0) continue;
      saved.splice(at, 1);
      all.splice(all.indexOf(exchange), 1);
    }
  }
  return all;
}

/** What the person said last and nobody answered. Such words are not saved. */
export const unanswered = (turns: CallState['turns']) => turns.filter((turn) => turn.role === 'user' && !turns.some((other) => other.role === 'model' && other.exchange === turn.exchange))
  .map(({ text }) => text.trim()).filter(Boolean).join(' ');

const LAST_SECONDS = 180;
const LAST_LOOKUPS = 4;
/** What of a talk is nearly used up, so it is said without being asked for. */
export const nearLimit = (left: number, room: LookupRoom | undefined) => ({
  time: left > 0 && left <= LAST_SECONDS,
  lookups: Boolean(room && (room.mostLookups - room.lookups <= LAST_LOOKUPS || room.chars >= room.mostChars * 0.85)),
});

import { cardOf } from '../../chat-asks/types';
import type { ChatTurn } from '../../chat/types';

/** What a message has to do with cards: the one it answers, and what came after its own. `resting` while the next message is on its way. */
export function askAround(turns: readonly ChatTurn[], turn: ChatTurn, resting: boolean) {
  const index = turns.indexOf(turn);
  const before = turn.activity?.answers && cardOf(turns[index - 1]?.activity?.ask) ? turns[index - 1]!.activity!.ask : undefined;
  if (!turn.activity?.ask) return { asked: before };
  return { asked: before, next: turns[index + 1], later: Math.max(0, turns.length - index - 2), going: resting && index === turns.length - 1 };
}

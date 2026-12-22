export interface SpokenTurn {
  id: number;
  exchange: number;
  role: 'user' | 'model';
  text: string;
}

/**
 * Adds a piece of transcript. Google sends what it heard and what it said on separate
 * tracks in no fixed order, so within one exchange the question is kept above the answer.
 */
export function addSpeech(turns: SpokenTurn[], exchange: number, role: SpokenTurn['role'], text: string): SpokenTurn[] {
  const index = turns.findIndex((turn) => turn.exchange === exchange && turn.role === role);
  if (index >= 0) return turns.map((turn, at) => (at === index ? { ...turn, text: turn.text + text } : turn));
  const entry = { id: exchange * 2 + (role === 'model' ? 1 : 0), exchange, role, text };
  const answer = role === 'user' ? turns.findIndex((turn) => turn.exchange === exchange) : -1;
  return answer < 0 ? [...turns, entry] : [...turns.slice(0, answer), entry, ...turns.slice(answer)];
}

/** A finished or interrupted reply starts a new exchange; one with no reply yet stays open. */
export const nextExchange = (turns: SpokenTurn[], exchange: number) =>
  turns.some((turn) => turn.exchange === exchange && turn.role === 'model') ? exchange + 1 : exchange;

export const transcriptText = (turns: SpokenTurn[], names: Record<SpokenTurn['role'], string>) =>
  turns.map((turn) => `${names[turn.role]}: ${turn.text.trim()}`).filter(Boolean).join('\n');

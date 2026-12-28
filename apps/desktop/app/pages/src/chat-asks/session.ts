import type { JSONValue } from 'ai';
import { ASKING, questionLanguage } from '../generate/ask-totals';
import type { Locale } from '../generate/types';
import { type AskedTurn, asking, checkAsk } from './check';
import { copied, unfilled } from './copied';
import { foreign } from './language';
import { ASK_REFUSED, ASK_RULES, ASK_TOOL } from './tool';
import type { AskCard } from './types';

/** What a request says about the card, for an answer that goes on without it. */
export const WITHOUT_ASKING = { tool: ASK_TOOL.name, texts: [ASK_RULES, ASKING] };

/** `answer` ends the message with a question. `result` goes back to the model, which goes on without one. `without`: it goes on without the tool. */
export type AskOutcome = { answer: string } | { result: JSONValue } | 'without';

/** One answer that may end in a question for the person. */
export class AskSession {
  /** What the page shows. Only a sound call makes one. */
  card?: AskCard;

  /** What the person wrote, without what it quotes. */
  private readonly own: string;
  private over = false;

  /** `message` is the person's own one, so for the answer to a card the one whose language counts. `instructions` is what the model was told. */
  constructor(private readonly turns: readonly AskedTurn[], private readonly locale: Locale, message: string, private readonly instructions = '') {
    this.own = message.replace(/^>.*$/gm, '').trim();
  }

  readonly tool = ASK_TOOL;

  /** `said` is what the model wrote before the call. With `others`, it wants to look something up as well, and that comes first. Undefined for a call that is not a question. */
  readonly call = (name: string, input: unknown, said: string, others: boolean): AskOutcome | undefined => {
    if (name !== ASK_TOOL.name) return undefined;
    // The tool is not in the request any more.
    if (this.over) return { result: { error: ASK_REFUSED.over } };
    if (others) return { result: { error: ASK_REFUSED.first } };
    // Who asks for that gets the answer, and Lumen's own card where there is one. Only the model can tell, as no list of words decides it.
    if (/^true$/i.test(String((input as { deletes?: unknown } | null)?.deletes))) return this.without();
    const asked = checkAsk(input, this.turns);
    if (asked.state === 'refused') return { result: { error: ASK_REFUSED[asked.why] } };
    // A model that lost the language once wrote the next card in the wrong one as well, and answers in the right one without the tool.
    if (foreign(this.own, asked.questions)) return this.without();
    const shown = asked.questions.flatMap(({ question, options = [] }) => [question, ...options.flatMap(({ label, note = '' }) => [label, note])]);
    if (unfilled(asked.questions, input) || copied(shown, `${this.instructions}\n${ASK_TOOL.description}`)) return this.without();
    const { answer, ask } = asking(said, asked, questionLanguage(this.own, this.locale));
    this.card = ask;
    return { answer };
  };

  private without() {
    this.over = true;
    return 'without' as const;
  }
}

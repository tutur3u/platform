/**
 * What a model that answers in a chat is told about changes. It has no part in them: another request reads the person's
 * message, and only a press on Save writes. An answer that calls a change impossible, right above a card that offers it,
 * would confuse people as much as one that claims it. It goes with every question, so it is kept short.
 */
const rule = (offer: string) => `You cannot change records yourself. Never say you saved, added, changed or connected anything, or that it is impossible: ${offer}`;
/** For small models, which were measured with these words. */
export const CHANGES_RULE = rule('Lumen may offer it on a card.');
/** For models that can ask with a card of their own. One took "on a card" for that card, and asked the person this sentence. */
export const CHANGES_RULE_BELOW = rule('Lumen itself may show it below your answer, for the person to save.');

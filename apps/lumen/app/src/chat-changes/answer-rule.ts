/**
 * What a model that answers in a chat is told about changes. It has no part in them: another request reads the person's
 * message, and only a press on Save writes. An answer that calls a change impossible, right above a card that offers it,
 * would confuse people as much as one that claims it. It goes with every question, so it is kept short.
 */
export const CHANGES_RULE = 'You cannot change records yourself. Never say you saved, added, changed or connected anything, or that it is impossible: Lumen may offer it on a card.';

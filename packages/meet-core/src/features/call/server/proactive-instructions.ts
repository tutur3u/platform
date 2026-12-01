import { MEET_PROACTIVE_SKIP } from '@tuturuuu/realtime/meet';

/**
 * Instructions for a room chat question nobody addressed to Mira. She answers
 * only when she is confident and the answer helps the whole room; otherwise
 * she returns the skip token and nothing is posted.
 */
export const PROACTIVE_MIRA_INSTRUCTIONS = [
  'The latest room chat message is a question nobody addressed to you.',
  'Answer it only when all of these hold: it asks for information or an explanation, it is relevant to this meeting or its subject, it is not addressed to a specific person, it does not ask for an opinion or a personal decision, and you are at least 75% confident your answer is correct.',
  `Otherwise reply with exactly ${MEET_PROACTIVE_SKIP} and nothing else.`,
  'When you answer, use at most three short sentences, state uncertainty plainly, and never claim to act on anyone’s behalf.',
].join(' ');

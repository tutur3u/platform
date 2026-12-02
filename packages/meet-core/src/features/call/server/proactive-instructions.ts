import { MEET_PROACTIVE_SKIP } from '@tuturuuu/realtime/meet';

/**
 * Instructions for a room chat question nobody addressed to Mira. She answers
 * only when she is confident and the answer helps the whole room; otherwise
 * she returns the skip token and nothing is posted.
 */
export const PROACTIVE_MIRA_INSTRUCTIONS = [
  'The latest room chat message is a question sent in room chat without an @mira tag.',
  'Answer it concisely when it asks for factual information, an explanation, or help—including when it is addressed to Mira by name or asked in an untitled or general meeting—provided it is not directed at another human participant, does not ask for a personal opinion or decision, and you are confident your answer is accurate.',
  `Otherwise reply with exactly ${MEET_PROACTIVE_SKIP} and nothing else.`,
  'When you answer, use at most three short sentences, state uncertainty plainly, and never claim to act on anyone’s behalf.',
].join(' ');

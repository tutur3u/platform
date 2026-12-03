import {
  isProactiveSkip,
  MEET_PROACTIVE_CONFIDENCE_THRESHOLD,
  MEET_PROACTIVE_SKIP,
  type MeetProactiveAnswerOptions,
  type MeetProactiveLength,
} from '@tuturuuu/realtime/meet';

const LENGTH: Record<MeetProactiveLength, string> = {
  brief: 'When you answer, use one or two short sentences.',
  standard: 'When you answer, use at most three short sentences.',
  detailed:
    'When you answer, use a short paragraph or up to five bullet points.',
};

export const DEFAULT_PROACTIVE_OPTIONS: MeetProactiveAnswerOptions = {
  confidence: 'balanced',
  length: 'standard',
  language: 'auto',
};

/**
 * Instructions for a room chat question nobody addressed to Mira. She answers
 * only when she is confident and the answer helps the whole room; otherwise
 * she returns the skip token and nothing is posted. The first line states her
 * confidence, which the server compares with the room's minimum.
 */
export function proactiveMiraInstructions(
  options: MeetProactiveAnswerOptions = DEFAULT_PROACTIVE_OPTIONS
) {
  return [
    'The latest room chat message is a question sent in room chat without an @mira tag.',
    'Answer it when it asks for factual information, an explanation, or help—including when it is addressed to Mira by name or asked in an untitled or general meeting—provided it is not directed at another human participant, does not ask for a personal opinion or decision, and you are confident your answer is accurate.',
    `Otherwise reply with exactly ${MEET_PROACTIVE_SKIP} and nothing else.`,
    'When you answer, begin with one line "CONFIDENCE: N", where N is 0 to 100 for how sure you are the answer is accurate, then the answer on the next line.',
    LENGTH[options.length],
    'State uncertainty plainly and never claim to act on anyone’s behalf.',
  ].join(' ');
}

/** Instructions with the platform defaults, for callers without room options. */
export const PROACTIVE_MIRA_INSTRUCTIONS = proactiveMiraInstructions();

const CONFIDENCE_LINE =
  /^\s*\**\s*confidence\s*\**\s*[:=]\s*\**\s*(\d{1,3})\s*%?\s*\**\s*(?:\r?\n|$)/i;

/**
 * Removes the confidence line from a proactive answer and says whether the
 * answer clears the room's minimum; a skip token after the line is a skip.
 * An answer without the line counts as the balanced level, because the model
 * chose to answer rather than skip.
 */
export function gateProactiveAnswer(
  text: string,
  confidence: MeetProactiveAnswerOptions['confidence']
): { answer: string } | { skip: true } {
  const match = CONFIDENCE_LINE.exec(text);
  const stated = match
    ? Math.min(100, Number(match[1]))
    : MEET_PROACTIVE_CONFIDENCE_THRESHOLD.balanced;
  const answer = (match ? text.slice(match[0].length) : text).trim();
  if (
    isProactiveSkip(answer) ||
    stated < MEET_PROACTIVE_CONFIDENCE_THRESHOLD[confidence]
  )
    return { skip: true };
  return { answer };
}

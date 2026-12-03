import { isLikelyMeetQuestion } from '@tuturuuu/realtime/meet';
import type { CallChatMessage } from './call-state';

/** Human replies after a Mira answer that may still settle it. */
const FOLLOW_UP_WINDOW_MS = 10 * 60_000;
const FOLLOW_UP_LIMIT = 8;

const STOP_WORDS = new Set(
  (
    'the a an and or but is are was were be to of in on for with it this that ' +
    'what why how when where who which do does did can could should would i you ' +
    'we they he she my your our there here so just not no yes ok okay ' +
    'là và của có không được thì mà này đó cho với các những một em anh chị bạn ' +
    'mình tôi ạ nhé vậy thế gì sao nào'
  ).split(' ')
);

const CORRECTION =
  /^(no\b|nope\b|actually\b|not quite\b|that'?s (wrong|not right|incorrect)|wrong\b|incorrect\b)|\b(is wrong|isn'?t right|not correct|correction)\b|^(không\b|không phải|sai\b|chưa đúng|thực ra)|\b(sai rồi|không đúng|chưa chính xác)\b/i;

function terms(text: string) {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFC')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
  );
}

function overlap(a: Set<string>, b: Set<string>) {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared;
}

export type ProactiveAnswerState =
  | { collapsed: false }
  | { collapsed: true; correctedBy?: string };

/**
 * A proactive Mira answer folds away once a person answers or corrects the
 * same question after it. A follow-up counts when it shares at least two
 * meaningful words with the question or Mira's answer, or opens as a
 * correction right after it.
 */
export function proactiveAnswerState(
  chat: readonly CallChatMessage[],
  answer: CallChatMessage
): ProactiveAnswerState {
  if (!answer.proactive) return { collapsed: false };
  const question = chat.find(({ id }) => id === answer.replyToMessageId);
  const topic = terms(`${question?.body ?? ''} ${answer.body}`);
  const answeredAt = Date.parse(answer.createdAt);
  const index = chat.findIndex(({ id }) => id === answer.id);
  if (index < 0) return { collapsed: false };
  const followUps = chat
    .slice(index + 1)
    .filter(
      (message) =>
        !message.assistant &&
        !message.notice &&
        Date.parse(message.createdAt) - answeredAt <= FOLLOW_UP_WINDOW_MS
    )
    .slice(0, FOLLOW_UP_LIMIT);
  for (const [position, message] of followUps.entries()) {
    const corrects = CORRECTION.test(message.body.trim());
    const related = overlap(terms(message.body), topic) >= 2;
    if (corrects && (related || position === 0))
      return { collapsed: true, correctedBy: message.displayName };
    const asker =
      question &&
      (message.accountId ?? message.userId) ===
        (question.accountId ?? question.userId);
    if (related && !asker && !isLikelyMeetQuestion(message.body))
      return { collapsed: true };
  }
  return { collapsed: false };
}

export type MiraSuggestionKind = 'clarify' | 'summarize' | 'quiz' | 'actions';
export type MiraSuggestion = {
  kind: MiraSuggestionKind;
  /** A stable key, so a dismissed card stays dismissed. */
  key: string;
  /** The term to clarify, when the card is about one. */
  term?: string;
  /** People whose questions or lines led to the card. */
  count: number;
};

/** Questions sharing a term, within the window, before a clarify card. */
const SUGGESTION_DEFAULTS = { questions: 3, windowMs: 10 * 60_000 };
const ACTION_CUES =
  /(?:^|[^\p{L}\p{N}])(todo|to-do|action item|deadline|due|follow up|next step|i'?ll|we'?ll|will send|assign|hạn chót|việc cần làm|giao cho|sẽ gửi|bước tiếp)(?=$|[^\p{L}\p{N}])/iu;

/**
 * Picks at most one contextual Mira card from recent room chat. The room sets
 * the question count and window; three questions in ten minutes by default.
 * - clarify: that many questions inside the window share a term;
 * - quiz: the same term after the room has already clarified it once;
 * - actions: three or more lines inside the window read like commitments;
 * - summarize: forty or more lines since the last summary card.
 * Dismissed keys never return.
 */
export function pickMiraSuggestion(
  chat: readonly CallChatMessage[],
  now: number,
  dismissed: ReadonlySet<string>,
  limits: { questions: number; windowMs: number } = SUGGESTION_DEFAULTS
): MiraSuggestion | null {
  const recent = chat.filter(
    (message) =>
      !message.assistant &&
      !message.notice &&
      !message.replayed &&
      now - Date.parse(message.createdAt) <= limits.windowMs
  );
  const questions = recent.filter(({ body }) => isLikelyMeetQuestion(body));
  const termAuthors = new Map<string, Set<string>>();
  for (const question of questions)
    for (const term of terms(question.body)) {
      const authors = termAuthors.get(term) ?? new Set<string>();
      authors.add(question.accountId ?? question.userId);
      termAuthors.set(term, authors);
    }
  const [term, authors] =
    [...termAuthors].sort((a, b) => b[1].size - a[1].size)[0] ?? [];
  if (
    term &&
    authors &&
    questions.filter(({ body }) => terms(body).has(term)).length >=
      limits.questions
  ) {
    const clarify = `clarify:${term}`;
    if (!dismissed.has(clarify))
      return { kind: 'clarify', key: clarify, term, count: authors.size };
    const quiz = `quiz:${term}`;
    if (!dismissed.has(quiz))
      return { kind: 'quiz', key: quiz, term, count: authors.size };
  }
  const commitments = recent.filter(({ body }) =>
    ACTION_CUES.test(body.normalize('NFC'))
  );
  if (commitments.length >= 3) {
    const key = `actions:${commitments[0]!.id}`;
    if (!dismissed.has(key))
      return { kind: 'actions', key, count: commitments.length };
  }
  const human = chat.filter((message) => !message.assistant && !message.notice);
  const block = Math.floor(human.length / 40);
  if (block > 0) {
    const key = `summarize:${block}`;
    if (!dismissed.has(key))
      return { kind: 'summarize', key, count: human.length };
  }
  return null;
}

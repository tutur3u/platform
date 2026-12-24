import { redactStoredText } from '../secrets/redact';

/** What a chat is called until somebody names it: the start of its first question. */
export const titleFrom = (question: string) => redactStoredText(question.slice(0, 72));

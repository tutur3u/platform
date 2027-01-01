export const messageLimit = 20_000;
/** Tabs belong to pasted code. Anything else that can't be seen is refused. */
export const isPlainMessage = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= messageLimit &&
  !!value.trim() &&
  value.isWellFormed() &&
  !/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u.test(
    value.replaceAll(/[\n\t]/g, '')
  );
export type Turn = { question: string; answer: string };
/** Reserve room for the next message. Keep only complete, consecutive pairs. */
export function recent(turns: readonly Turn[]) {
  let left = 60_000;
  let start = turns.length;
  while (start > 0 && turns.length - start < 40) {
    const pair = turns[start - 1]!;
    left -= pair.question.length + pair.answer.length;
    if (left < 0) break;
    start--;
  }
  return turns.slice(start);
}
export function chatBody(action: {
  model: string;
  text: string;
  history?: readonly Turn[];
}) {
  return JSON.stringify({
    model: action.model,
    messages: [
      ...(action.history ?? []).flatMap(({ question, answer }) => [
        { role: 'user', content: question },
        { role: 'assistant', content: answer },
      ]),
      { role: 'user', content: action.text },
    ],
    stream: true,
  });
}

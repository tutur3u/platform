/** The same text with one-letter line breaks, as pages and text boxes hold it. */
export const oneBreak = (text: string) => text.replace(/\r\n?/g, '\n');

/** Where each character of `oneBreak(text)` stood in the text itself. */
export function origins(text: string) {
  if (!text.includes('\r\n')) return (at: number) => at;
  const places: number[] = [];
  for (let at = 0; at < text.length; at++) { places.push(at); if (text[at] === '\r' && text[at + 1] === '\n') at++; }
  places.push(text.length);
  return (at: number) => places[at]!;
}

/** The line break a text uses most, for what is added to it. */
export function usualBreak(text: string) {
  const all = text.match(/\r?\n/g) ?? [];
  return all.filter((found) => found === '\r\n').length * 2 > all.length ? '\r\n' : '\n';
}

/** What was typed in a text box, with the line breaks of the text it began as. A text box turns them all into one kind. */
export function withBreaks(before: string, typed: string) {
  if (!before.includes('\r')) return typed;
  const old = oneBreak(before);
  const most = Math.min(old.length, typed.length);
  let start = 0;
  while (start < most && old[start] === typed[start]) start++;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end] === typed[typed.length - 1 - end]) end++;
  const place = origins(before);
  return before.slice(0, place(start)) + typed.slice(start, typed.length - end).replace(/\n/g, usualBreak(before)) + before.slice(place(old.length - end));
}

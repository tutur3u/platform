import type { NoteFields } from './fields.ts';

/** How much of a line shows, and how much of a text is read to find it. */
const SHOWN = 120;
export const START = 1_000;

/**
 * What a note is called where only a row of it shows, and the line after that.
 * Without a title, its first line is the name.
 */
export function noteLines({ title, text }: Pick<NoteFields, 'title' | 'text'>) {
  const lines = text
    .slice(0, START)
    .split('\n')
    // The marks of a heading, a quote or a list say nothing here.
    .map((line) => line.replace(/^[\s#>*-]+/, '').trim())
    .filter(Boolean);
  const name = title.trim() || (lines.shift() ?? '');
  return {
    name: name.slice(0, SHOWN).toWellFormed(),
    line: (lines[0] ?? '').slice(0, SHOWN).toWellFormed(),
  };
}

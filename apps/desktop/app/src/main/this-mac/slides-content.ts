import { hasForm, keep, readObject } from './plain-json.ts';

/** Slides as in the web app: one Markdown text, "---" between two slides. */
export const SLIDES_FORMAT = 1;

/** What only gives the form: rules, fences and the line before the notes. */
const FORM = /^\s*(?:-{3,}|`{3,}.*|~{3,}.*|<!-- notes -->)\s*$/;

export function readSlidesContent(
  given: unknown,
  longest: number,
  clean: (text: string) => string
): { content: string; text: string } {
  const root = readObject(given, longest, clean);
  hasForm(root, SLIDES_FORMAT);
  const { markdown } = root;
  if (typeof markdown !== 'string') throw new Error('no slides');
  const lines = markdown
    .split('\n')
    .filter((line) => !FORM.test(line))
    .map((line) => line.replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, ''));
  return keep(root, longest, lines);
}

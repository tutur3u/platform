import { MARKS, marksIn } from '../../components/markdown-citations';
import type { Source, Turn, WebPage } from './types';

/** One source under an answer: a record of the library, or a page of the web. */
export type Cited = { number: number } & (
  | { source: Source; page?: undefined }
  | { page: WebPage; source?: undefined }
);

/** Nothing in code is a source. */
const CODE = /```[^]*?(?:```|$)|`[^`\n]*`/g;

/** The marks of a text in their order, each once. */
function marks(text: string): string[] {
  const found = [...text.replace(CODE, ' ').matchAll(MARKS)];
  return [...new Set(found.flatMap(([, inside]) => marksIn(inside ?? '')))];
}

/**
 * The sources of an answer, counted 1, 2, 3 as they come in its text, and then
 * those that it doesn't name. Lumen counts records and pages of the web apart.
 * A mark without a source has no number here, and stays as it was written.
 */
export function citesOf({
  answer,
  sources,
  web = [],
}: Pick<Turn, 'answer' | 'sources' | 'web'>) {
  const all = new Map<string, Pick<Cited, 'source' | 'page'>>([
    ...sources.map((source, at) => [`${at + 1}`, { source }] as const),
    ...web.map((page) => [`W${page.number}`, { page }] as const),
  ]);
  const order = [...new Set([...marks(answer), ...all.keys()])];
  const known = order.filter((mark) => all.has(mark));
  return {
    numbers: new Map(known.map((mark, at) => [mark, at + 1])),
    cited: known.map(
      (mark, at) => ({ number: at + 1, ...all.get(mark) }) as Cited
    ),
  };
}

/** While an answer is written, nobody knows its sources yet. They are counted all the same. */
export const countSoFar = (text: string): ReadonlyMap<string, number> =>
  new Map(marks(text).map((mark, at) => [mark, at + 1]));

/** An answer without its marks. They mean nothing in another text. What stands in code stays. */
export const withoutMarks = (
  answer: string,
  numbers: ReadonlyMap<string, number>
) =>
  answer.replace(
    new RegExp(`${CODE.source}| ?${MARKS.source}`, 'g'),
    (whole, inside?: string) =>
      inside !== undefined && marksIn(inside).every((mark) => numbers.has(mark))
        ? ''
        : whole
  );

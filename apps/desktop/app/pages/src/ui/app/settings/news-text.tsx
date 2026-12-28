import type { ReactNode } from 'react';
import type { Change } from '../../../../../src/shared/news/entries';
import { plainLines } from '../../../domain/plain-text';
import NewsMarkdown from './news-markdown';

export interface NewsTextProps {
  text: string;
  /** Its text can show its own picture, and no other one. */
  change: Pick<Change, 'picture' | 'pictures'>;
}

const words = (text: string) => plainLines(text).join('\n');
/** Most texts are a sentence or two without any signs, and need nothing loaded. */
export const isMarkdown = (text: string) =>
  words(text) !== text || text.includes('https://');

/**
 * The end of the last word. Only so much stays together with what follows it,
 * so that a very long word can still break in a narrow window.
 */
const WORD_END = /\S{1,8}$/u;

/**
 * What a change says. Render the final layout on the first frame.
 * `end` stays with the end of the last word. Only a plain text takes it.
 */
export function NewsText({
  end,
  ...props
}: NewsTextProps & { end?: ReactNode }) {
  const { text } = props;
  if (isMarkdown(text)) return <NewsMarkdown {...props} />;
  if (!end) return <p>{text}</p>;
  const last = WORD_END.exec(text)?.index ?? text.length;
  return (
    <p>
      {text.slice(0, last)}
      <span className="whitespace-nowrap">
        {text.slice(last)}
        {end}
      </span>
    </p>
  );
}

import type { Collection } from '../types';
import { lazy, Suspense, type ReactNode } from 'react';
import { plainLines } from '../../domain/plain-text';
import type { Changes } from './markdown-changes';

/** Asked for while a chat is still being read, so its messages show with their formatting at once. */
export const preloadMarkdown = () => import('./markdown-renderer');
const Renderer = lazy(preloadMarkdown);

export interface MarkdownProps {
  text: string;
  streaming?: boolean;
  /** Text of a record: dates that start a list item are shown like other dates, and headings stay below the record's title. */
  record?: boolean;
  /** Marks what differs from another text, for text of a record. */
  changes?: Changes;
  onCitation?: (index: number) => void;
  citation?: (index: number) => Citation | undefined;
  /** The number that is shown for each mark in the text, such as `W3`, when the sources are counted anew. */
  numbers?: ReadonlyMap<string, number>;
  /** For an answer that a page of the web could have led: the only addresses in it that can be pressed. */
  pressable?: readonly string[];
  /** What stands beside a block of code, such as a button that copies it. Give the same function each time. */
  codeActions?: (text: string) => ReactNode;
  /** The titles of the cited records, in the order of their numbers. Where the text names one, the name is a link too. */
  names?: readonly string[];
  /** The words of tags in a message a person sent, and what stands in their place. */
  mentions?: readonly {
    words: string;
    show: (children: ReactNode) => ReactNode;
  }[];
}

export interface Citation {
  /** Where the record is, for a link that names it. */
  record?: { id: string; collectionId: string };
  /** The page of the web behind it. It opens there, outside the app. */
  href?: string;
  /** The accessible name: the number, the record and the collection it belongs to. */
  label: string;
  /** The record's collection, whose icon the pill shows; absent when it was removed. */
  collection?: Pick<Collection, 'kind' | 'icon'>;
  /** Shown beside the pill on hover and keyboard focus. Touch goes straight to the source. */
  preview?: ReactNode;
}

export function Markdown(props: MarkdownProps) {
  return (
    <Suspense
      fallback={
        <p className="whitespace-pre-wrap break-words">
          {props.changes ? null : plainLines(props.text).join('\n')}
        </p>
      }
    >
      <Renderer {...props} />
    </Suspense>
  );
}

import type { Collection } from '../types';
import { lazy, Suspense, type ReactNode } from 'react';

const Renderer = lazy(() => import('./markdown-renderer'));

export interface MarkdownProps {
  text: string;
  streaming?: boolean;
  onCitation?: (index: number) => void;
  citation?: (index: number) => Citation | undefined;
}

export interface Citation {
  /** The accessible name: the number, the record and the collection it belongs to. */
  label: string;
  /** The record's collection, whose icon the pill shows; absent when it was removed. */
  collection?: Pick<Collection, 'kind' | 'icon'>;
  /** Shown beside the pill on hover and keyboard focus. Touch goes straight to the source. */
  preview?: ReactNode;
}

export function Markdown(props: MarkdownProps) {
  return (
    <Suspense fallback={<p className="whitespace-pre-wrap break-words">{props.text}</p>}>
      <Renderer {...props} />
    </Suspense>
  );
}

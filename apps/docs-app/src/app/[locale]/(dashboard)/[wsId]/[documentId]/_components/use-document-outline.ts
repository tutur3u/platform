'use client';

import type { Editor } from '@tiptap/react';
import {
  type RefObject,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  activeHeadingIndex,
  type OutlineHeading,
  outlineHeadings,
} from './document-outline-model';

const EMPTY: OutlineHeading[] = [];

/**
 * Headings of the live editor, recomputed on each document change, plus the
 * section in view inside `scrollRef`.
 */
export function useDocumentOutline(
  editor: Editor | null,
  scrollRef: RefObject<HTMLElement | null>
) {
  const [cache] = useState(() => ({ key: '', value: EMPTY }));
  const headings = useSyncExternalStore(
    (notify) => {
      if (!editor) return () => {};
      editor.on('update', notify);
      return () => {
        editor.off('update', notify);
      };
    },
    () => {
      if (!editor || editor.isDestroyed) return EMPTY;
      const next = outlineHeadings(editor.state.doc);
      const key = next.map((h) => `${h.level}:${h.pos}:${h.text}`).join('|');
      if (key !== cache.key) Object.assign(cache, { key, value: next });
      return cache.value;
    },
    () => EMPTY
  );
  const [active, setActive] = useState(0);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !editor || headings.length === 0) return;
    const measure = () => {
      if (editor.isDestroyed) return;
      const line = container.getBoundingClientRect().top + 96;
      const tops = headings.map((heading) => {
        const dom = editor.view.nodeDOM(heading.pos);
        return dom instanceof HTMLElement
          ? dom.getBoundingClientRect().top
          : Number.POSITIVE_INFINITY;
      });
      setActive(activeHeadingIndex(tops, line));
    };
    measure();
    container.addEventListener('scroll', measure, { passive: true });
    return () => container.removeEventListener('scroll', measure);
  }, [editor, headings, scrollRef]);

  const goTo = (heading: OutlineHeading) => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.nodeDOM(heading.pos);
    if (dom instanceof HTMLElement)
      dom.scrollIntoView({ behavior: 'smooth', block: 'start' });
    editor.commands.setTextSelection(heading.pos + 1);
  };

  return { headings, active, goTo };
}

'use client';

import { type RefObject, useRef, useState } from 'react';
import {
  insertWikiLink,
  type WikiEditorSelection,
  wikiLinkQueryAt,
} from './wiki-editor-commands';
import type { WikiLinkCandidate } from './wiki-link-picker';

/**
 * Text state helpers shared by the editor and its pickers. The latest value
 * lives in a ref so async work (uploads) never writes over newer typing.
 */
export function useWikiEditorText(
  value: string,
  onChange: (value: string) => void
) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(value);
  latest.current = value;

  const selection = (): WikiEditorSelection => ({
    value: latest.current,
    start: textarea.current?.selectionStart ?? latest.current.length,
    end: textarea.current?.selectionEnd ?? latest.current.length,
  });
  const update = (next: string) => {
    latest.current = next;
    onChange(next);
  };
  const commit = (next: WikiEditorSelection) => {
    update(next.value);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(next.start, next.end);
    });
  };
  const insert = (text: string) => {
    const current = selection();
    commit({
      value:
        current.value.slice(0, current.start) +
        text +
        current.value.slice(current.end),
      start: current.start + text.length,
      end: current.start + text.length,
    });
  };
  return { textarea, latest, selection, update, commit, insert };
}

type EditorText = ReturnType<typeof useWikiEditorText>;

/** `[[` picker state: the open marker's offset and the query typed so far. */
export function useWikiLinkPickerState(text: EditorText, enabled: boolean) {
  const [picker, setPicker] = useState<{ start: number; query: string } | null>(
    null
  );
  const caretOf = (state: { start: number; query: string }) =>
    state.start + 2 + state.query.length;

  return {
    open: picker !== null,
    query: picker?.query ?? '',
    /** Call after each textarea change to open the picker on `[[`. */
    detect: (next: string, caret: number) => {
      if (!enabled || picker) return;
      const found = wikiLinkQueryAt(next, caret);
      if (found && found.query === '')
        setPicker({ start: found.start, query: '' });
    },
    /** Toolbar entry: inserts `[[` at the selection and opens the picker. */
    start: () => {
      const current = text.selection();
      text.update(
        `${current.value.slice(0, current.start)}[[${current.value.slice(current.end)}`
      );
      setPicker({ start: current.start, query: '' });
    },
    setQuery: (query: string) => {
      if (!picker) return;
      const value = text.latest.current;
      text.update(
        value.slice(0, picker.start + 2) + query + value.slice(caretOf(picker))
      );
      setPicker({ ...picker, query });
    },
    pick: (candidate: WikiLinkCandidate) => {
      if (!picker) return;
      const path = candidate.space
        ? `${candidate.space}:${candidate.path}`
        : candidate.path;
      setPicker(null);
      text.commit(
        insertWikiLink(text.latest.current, picker.start, caretOf(picker), {
          path,
          title: candidate.title,
        })
      );
    },
    close: () => setPicker(null),
  };
}

export function useWikiImageUpload(
  text: EditorText,
  onUploadImage: ((file: File) => Promise<{ url: string }>) | undefined,
  onError: () => void
) {
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File) => {
    if (!onUploadImage || !file.type.startsWith('image/')) return;
    setUploading(true);
    try {
      const { url } = await onUploadImage(file);
      const alt = file.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
      text.insert(`![${alt}](${url.replace(/[()\s]/g, encodeURIComponent)})`);
    } catch {
      onError();
    } finally {
      setUploading(false);
    }
  };
  return { uploading, upload };
}

export type WikiTextareaRef = RefObject<HTMLTextAreaElement | null>;

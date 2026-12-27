import type { JSONContent } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Schema, Slice } from '@tiptap/pm/model';
import { type Editor, EditorContent, useEditor } from '@tiptap/react';
import type { EditorProps } from '@tiptap/pm/view';
import { toast } from '@tuturuuu/ui/sonner';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { cleanPasted, mayLink, opens } from './clean';
import { extensions, type TextWords } from './extensions';
import './formatted-text.css';
import { isWritten, toStored } from './kept';
import { TextTools } from './text-tools';

export type { JSONContent };
export { textSchema } from './extensions';
export { same, toPage, toStored } from './kept';

/** What stands on the page for something that it can't show. */
export function useTextWords(placeholder: string): TextWords {
  const { t } = useI18n();
  return {
    placeholder,
    open: t('text.unfold'),
    close: t('text.fold'),
    done: (text) => t('text.done', { text }),
    kept: ({ type, attrs }) => {
      const said = (...names: string[]) =>
        names
          .map((name) => attrs?.[name])
          .find(
            (value): value is string =>
              typeof value === 'string' && value.trim() !== ''
          );
      if (type === 'mention')
        return `${attrs?.entityType === 'task' ? '#' : '@'}${said('displayName', 'label') ?? ''}`;
      if (type === 'image' || type === 'imageResize')
        return [t('text.keptPicture'), said('alt', 'title')]
          .filter(Boolean)
          .join(': ');
      if (type === 'video' || type === 'youtube') return t('text.keptVideo');
      if (type === 'citation') return t('text.keptSource');
      if (type === 'bibliography') return t('text.keptSources');
      return t('text.keptOther');
    },
  };
}

interface FormattedTextProps {
  /** From `toPage`. Another text needs another `key`. */
  page: JSONContent;
  label: string;
  placeholder?: string;
  /** Something was written. `read` gives the whole text as it is stored; call it when it is saved, not for each key. */
  onWrite: (read: () => JSONContent) => void;
  /** A file was dropped or pasted. */
  onFile?: () => void;
  /** Reads a pasted text that has no form yet. Null: it is pasted as it is. */
  readText?: (text: string, schema: Schema) => Slice | null;
  /** The arrow up at the very start of the text. */
  onLeaveUp?: () => void;
  editorRef?: RefObject<Editor | null>;
  readOnly?: boolean;
}

/** A text that is formatted while it is written, for Notes and Docs. It asks for nothing from outside and starts no code. */
export function FormattedText({
  page,
  label,
  placeholder = '',
  onWrite,
  onFile,
  readText,
  onLeaveUp,
  editorRef,
  readOnly = false,
}: FormattedTextProps) {
  const { t } = useI18n();
  const words = useTextWords(placeholder);
  /** After Escape, Tab goes on to the next field instead of moving a list. */
  const leaves = useRef(false);
  const now = useRef({ onWrite, onFile, readText, onLeaveUp });
  now.current = { onWrite, onFile, readText, onLeaveUp };
  const hasFile = (data: DataTransfer | null) => {
    if (
      !data?.files.length ||
      data.types.includes('text/html') ||
      data.types.includes('text/plain')
    )
      return false;
    now.current.onFile?.();
    return true;
  };
  // A plain click places the caret. With Command it opens the link; the app asks before the browser does.
  // The browser itself never follows one, not even one without an address, which would open this page again.
  const follow = (event: MouseEvent) => {
    const link = (event.target as Element).closest?.('a');
    if (!link) return false;
    event.preventDefault();
    const href = link.getAttribute('href');
    if (event.button === 0 && (readOnly || event.metaKey || event.ctrlKey)) {
      if (opens(href)) window.open(href, '_blank', 'noopener,noreferrer');
      else if (mayLink(href)) toast(t('text.linkStays'));
    }
    return true;
  };
  // Once for each editor: this builds the whole schema.
  const [parts] = useState(() => extensions(words));
  const editor = useEditor({
    extensions: parts,
    content: page,
    editable: !readOnly,
    // The page may not add styles; `styles.css` has these.
    injectCSS: false,
    onUpdate: ({ editor: current, transaction }) => {
      if (isWritten(transaction))
        now.current.onWrite(() => toStored(current.getJSON()));
    },
    editorProps: {
      attributes: {
        class: 'formatted-text',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        'aria-description': readOnly ? '' : t('text.leave'),
        spellcheck: 'true',
        'data-saves-itself': '',
      },
      transformPastedHTML: cleanPasted,
      // Pasted without its form (⇧⌘V), a text stays as it is.
      clipboardTextParser: ((text, _, isPlain, view) =>
        isPlain
          ? null
          : (now.current.readText?.(text, view.state.schema) ??
            null)) as NonNullable<EditorProps['clipboardTextParser']>,
      handlePaste: (view, event) => {
        if (hasFile(event.clipboardData)) return true;
        // So one "Undo" takes back the paste, and not what was typed just before it.
        if (now.current.readText) view.dispatch(closeHistory(view.state.tr));
        return false;
      },
      handleDrop: (_, event) => hasFile(event.dataTransfer),
      handleDOMEvents: {
        keydown: (_, event) => {
          const goes = event.key === 'Tab' && leaves.current;
          if (event.key !== 'Shift')
            leaves.current = event.key === 'Escape' && !event.isComposing;
          // Not handled here, so the browser moves the focus.
          return goes;
        },
        click: (_, event) => follow(event),
        auxclick: (_, event) => follow(event),
      },
      handleKeyDown: (view, event) => {
        if (event.isComposing) return false;
        const { selection } = view.state;
        if (
          event.key === 'ArrowUp' &&
          now.current.onLeaveUp &&
          selection.empty &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.altKey &&
          selection.$from.parentOffset === 0 &&
          selection.$from.before(1) === 0
        ) {
          now.current.onLeaveUp();
          return true;
        }
        // The first point of a list can't go deeper. Tab stays in the list all the same.
        if (
          event.key === 'Tab' &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          for (let depth = selection.$from.depth; depth > 0; depth--) {
            const { name } = selection.$from.node(depth).type;
            if (name.startsWith('table')) return false;
            if (name === 'listItem' || name === 'taskItem') {
              if (event.shiftKey) current.current?.commands.liftListItem(name);
              else current.current?.commands.sinkListItem(name);
              return true;
            }
          }
        }
        return false;
      },
    },
  });
  const current = useRef<Editor | null>(null);
  current.current = editor;
  useEffect(() => {
    if (!editorRef) return;
    editorRef.current = editor;
    return () => {
      editorRef.current = null;
    };
  }, [editor, editorRef]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!readOnly && <TextTools editor={editor} />}
      <EditorContent editor={editor} className="flex flex-1 flex-col" />
    </div>
  );
}

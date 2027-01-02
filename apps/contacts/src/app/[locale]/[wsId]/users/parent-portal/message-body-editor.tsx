'use client';

import { EditorContent, useEditor } from '@tiptap/react';
import { toast } from '@tuturuuu/ui/sonner';
import {
  contentOfText,
  isPlainMessage,
  MESSAGE_LIMITS,
  MESSAGE_MEDIA_TYPES,
  type MessageContent,
  messageMediaCount,
  messageText,
  parseMessageContent,
} from '@tuturuuu/users-core/lib/message-content';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { MESSAGE_TEXT } from './message-content-view';
import {
  insertFile,
  messageExtensions,
  removeFile,
} from './message-extensions';
import { kindOf, MessageFileError } from './message-file';
import type { useMessageFiles } from './message-files';
import type { OpenMessage } from './message-model';
import { MessageToolbar } from './message-toolbar';

type Words = Pick<OpenMessage, 'body' | 'content' | 'unsupported'>;

const PICK = {
  // Every picture the browser can read: it is saved again as one of ours.
  image: 'image/*',
  video: MESSAGE_MEDIA_TYPES.video.join(','),
} as const;

/**
 * What the message is now, as the server will read it. Text that cannot be
 * saved keeps the last words that could.
 */
function wordsOf(document: unknown): Partial<Words> {
  const content = parseMessageContent(document);
  if (!content) return { unsupported: true };
  return {
    body: messageText(content),
    content: isPlainMessage(content) ? null : content,
    unsupported: false,
  };
}

const noFiles = { images: 0, videos: 0, youtube: 0 };

/**
 * Where staff write a message. It keeps its own text: a new message needs a
 * new `key`. Files go between the paragraphs, where the cursor is.
 */
export function MessageBodyEditor({
  body,
  compact = false,
  content,
  disabled,
  labelledBy,
  onChange,
  upload,
}: {
  body: string;
  /** For a short text beside others. */
  compact?: boolean;
  content: MessageContent | null;
  disabled: boolean;
  labelledBy: string;
  onChange: (words: Partial<Words>) => void;
  upload: ReturnType<typeof useMessageFiles>['upload'];
}) {
  const t = useTranslations('parent-portal');
  const picker = useRef<HTMLInputElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const drop = useRef<(files: File[], at?: number) => void>(() => undefined);
  const last = useRef('');

  const editor = useEditor({
    content: content ?? contentOfText(body),
    extensions: messageExtensions,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        'aria-labelledby': labelledBy,
        'aria-multiline': 'true',
        class: `${MESSAGE_TEXT} ${compact ? 'min-h-24' : 'min-h-56'} px-3 py-2 outline-none`,
        role: 'textbox',
      },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        // Word also puts a picture of the text beside the text itself.
        if (files.length === 0 || event.clipboardData?.getData('text/plain')) {
          return false;
        }
        drop.current(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (moved || files.length === 0) return false;
        event.preventDefault();
        drop.current(
          files,
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        );
        return true;
      },
    },
    onCreate: ({ editor: created }) => {
      last.current = JSON.stringify(wordsOf(created.getJSON()));
    },
    onUpdate: ({ editor: updated }) => {
      const words = wordsOf(updated.getJSON());
      const text = JSON.stringify(words);
      // Moving around or an empty line at the end changes nothing to save.
      if (text === last.current) return;
      last.current = text;
      change.current(words);
    },
  });
  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [disabled, editor]);

  const counts = content ? messageMediaCount(content) : noFiles;
  const add = async (files: File[], at?: number) => {
    if (!editor || disabled) return;
    if (at !== undefined) editor.commands.setTextSelection(at);
    const room = {
      image: MESSAGE_LIMITS.images - counts.images,
      video: MESSAGE_LIMITS.videos - counts.videos,
    };
    for (const file of files) {
      const kind = kindOf(file);
      if (room[kind]-- <= 0) {
        toast.error(t(`messages.media.${kind}_limit`));
        return;
      }
      // One is placed before the next is prepared, so they keep their order.
      await new Promise<void>((placed) => {
        upload(file, (mediaId, { height, width }) => {
          if (!editor.isDestroyed) {
            insertFile(editor, {
              type: 'media',
              attrs: { mediaId, kind, width, height },
            });
          }
          placed();
          return () => removeFile(editor, mediaId);
        })
          .catch((error: unknown) => {
            const problem =
              error instanceof MessageFileError ? error.problem : 'failed';
            toast.error(t(`messages.media.${problem}`));
          })
          .finally(placed);
      });
    }
  };
  drop.current = (files, at) => void add(files, at);

  return (
    <div className="rounded-md border border-input has-focus-visible:border-ring">
      {editor && (
        <MessageToolbar
          counts={counts}
          disabled={disabled}
          editor={editor}
          onPick={(kind) => {
            if (!picker.current) return;
            picker.current.accept = PICK[kind];
            picker.current.multiple = kind === 'image';
            picker.current.click();
          }}
        />
      )}
      <input
        aria-hidden="true"
        className="hidden"
        data-testid="message-file"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          void add(files);
        }}
        ref={picker}
        tabIndex={-1}
        type="file"
      />
      <EditorContent editor={editor} />
    </div>
  );
}

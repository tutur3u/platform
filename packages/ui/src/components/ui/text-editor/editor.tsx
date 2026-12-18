'use client';

import { TextSelection } from '@tiptap/pm/state';
import {
  type Editor,
  EditorContent,
  type JSONContent,
  useEditor,
} from '@tiptap/react';
import { debounce } from 'lodash';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { observeCollaborationCarets } from './collaboration-carets';
import { migrateInlineImagesToBlock } from './content-migration';
import { CitationToolbarButton } from './citation/citation-layer';
import { CitationScope } from './citation-scope';
import { BlockDragHandle } from './block-drag-handle';
import { getRichTextEditorClasses } from './editor-classes';
import { getEditorExtensions } from './extensions';
import {
  editorExitDomEvents,
  handleEditorExitKeys,
  handleListIndentation,
  handlePlainEnterFallback,
} from './keyboard';
import type { RichTextEditorProps } from './editor-props';
import { SlashMenu } from './slash-menu';
import { TableBubbleMenu, TableContextMenu } from './table-menu';
import { FixedToolbar, ToolBar } from './tool-bar';
import { useSlashCommandsEnabled, useToolbarLabel } from './toolbar-labels';

export type { RichTextEditorProps } from './editor-props';

const hasContent = (node: JSONContent): boolean => {
  // Check for text content
  if (node.text && node.text.trim().length > 0) return true;

  // Check for media content (images, videos, YouTube embeds, tables, etc.)
  if (
    node.type &&
    [
      'image',
      'imageResize',
      'youtube',
      'video',
      'mention',
      'table',
      'citation',
    ].includes(node.type)
  ) {
    return true;
  }

  // Recursively check children
  if (node.content && node.content.length > 0) {
    return node.content.some((child: JSONContent) => hasContent(child));
  }

  // Empty paragraphs or empty doc should return false
  return false;
};

function syncEditorContent(editor: Editor, nextContent: JSONContent | null) {
  // An editor torn down between scheduling and running a sync (unmount, or a
  // replaced instance) has no view or commands left to write into.
  if (editor.isDestroyed) return;
  const migratedContent = migrateInlineImagesToBlock(nextContent);
  const currentContent = editor.getJSON();
  const contentChanged =
    JSON.stringify(currentContent) !== JSON.stringify(migratedContent);

  if (contentChanged) {
    editor.commands.setContent(
      migratedContent || { type: 'doc', content: [] },
      {
        emitUpdate: false,
      }
    );
  }
}

/**
 * Hides the formatting toolbar until focus lands inside the editor. Hidden takes
 * no space, so the content starts where the toolbar would be. Scoped to the
 * `group` wrapper below so focus on a toolbar button keeps it visible — otherwise
 * the toolbar would disappear on mousedown, before the click could land.
 */
export const REVEAL_TOOLBAR_ON_FOCUS_CLASS_NAME =
  'hidden group-focus-within:flex';

function serializeEditorContent(content: JSONContent | null) {
  return JSON.stringify(content ?? { type: 'doc', content: [] });
}

export function RichTextEditor({
  content,
  onChange,
  onImmediateChange,
  readOnly = false,
  titlePlaceholder = 'What is the title?',
  writePlaceholder = 'Write something...',
  saveButtonLabel,
  savedButtonLabel,
  className,
  workspaceId,
  onImageUpload,
  flushPendingRef,
  onArrowUp,
  onArrowLeft,
  editorRef: externalEditorRef,
  initialCursorOffset,
  onEditorReady,
  onConvertToTask,
  yjsDoc,
  yjsProvider,
  collaborationUser,
  allowCollaboration = false,
  allowEmbeds = true,
  revealToolbarOnFocus = false,
  fillHeight = false,
  mentionTranslations,
  renderTaskMention,
  toolbarLeadingContent,
  toolbarToolsLabel,
  toggleBlockLabel,
  copyLabels,
  citations,
}: RichTextEditorProps) {
  // Use refs to ensure we have stable references for handlers
  const onImageUploadRef = useRef(onImageUpload);
  const workspaceIdRef = useRef(workspaceId);
  const onChangeRef = useRef(onChange);
  const onImmediateChangeRef = useRef(onImmediateChange);
  const onArrowUpRef = useRef(onArrowUp);
  const onArrowLeftRef = useRef(onArrowLeft);
  const debouncedOnChangeRef = useRef<ReturnType<typeof debounce> | null>(null);
  // Track when we're in a programmatic update to skip content sync
  const isProgrammaticUpdateRef = useRef(false);
  const hasDeferredExternalContentRef = useRef(false);
  const deferredExternalContentRef = useRef<JSONContent | null>(null);
  const deferredEditorSnapshotRef = useRef<string | null>(null);
  const getDelegatedImageUpload = useCallback(
    () => onImageUploadRef.current,
    []
  );

  // Collaboration bindings decide which extensions the editor is built with, and
  // `Editor.setOptions({ extensions })` does NOT rebuild the extension manager —
  // it only refreshes editor props. So a binding change has to recreate the
  // editor through `useEditor`'s dependency array. Without this, an editor first
  // created while collaboration was still off (e.g. a task dialog opened from a
  // deep link, which mounts before the task has hydrated) never gains the
  // Collaboration extension, and content that lives only in the Yjs document can
  // never render.
  //
  // ONLY the document binding belongs in that dependency array. The Yjs document
  // is what the content lives in, so getting it wrong is a correctness bug worth
  // a rebuild. The provider only feeds CollaborationCaret (remote cursor labels),
  // which is cosmetic and normally already attached because the provider exists
  // before this subtree mounts — rebuilding a live editor for it would tear down
  // the ProseMirror view (losing selection and scroll position) and re-run the
  // Yjs binding over the whole document mid-session, which on a large document is
  // an expensive, user-visible hiccup for no content benefit.
  const collaborationDoc = allowCollaboration ? yjsDoc : undefined;
  const collaborationProvider = allowCollaboration ? yjsProvider : undefined;

  useEffect(() => {
    onImageUploadRef.current = onImageUpload;
    workspaceIdRef.current = workspaceId;
    onChangeRef.current = onChange;
    onImmediateChangeRef.current = onImmediateChange;
    onArrowUpRef.current = onArrowUp;
    onArrowLeftRef.current = onArrowLeft;
  }, [
    onImageUpload,
    workspaceId,
    onChange,
    onImmediateChange,
    onArrowUp,
    onArrowLeft,
  ]);

  const debouncedOnChange = useMemo(
    () =>
      debounce((newContent: JSONContent) => {
        onChangeRef.current?.(hasContent(newContent) ? newContent : null);
      }, 500),
    []
  );

  // Store debounced function ref for flushing
  useEffect(() => {
    debouncedOnChangeRef.current = debouncedOnChange;
  }, [debouncedOnChange]);

  useEffect(() => {
    return () => {
      debouncedOnChange.cancel();
    };
  }, [debouncedOnChange]);

  const getEditorClasses = useMemo(
    () => getRichTextEditorClasses({ className, readOnly }),
    [className, readOnly]
  );

  // Screen readers announce how to leave, since Tab stays in lists and tables.
  const exitHint = useToolbarLabel()('keyboard-exit-hint');
  const editorAttributes = useMemo(() => {
    const attributes: Record<string, string> = { class: getEditorClasses };
    if (!readOnly) attributes['aria-description'] = exitHint;
    return attributes;
  }, [getEditorClasses, readOnly, exitHint]);
  const editor = useEditor(
    {
      extensions: getEditorExtensions({
        titlePlaceholder,
        writePlaceholder,
        doc: collaborationDoc,
        provider: collaborationProvider,
        collaborationUser: allowCollaboration ? collaborationUser : undefined,
        onImageUpload,
        onVideoUpload: onImageUpload,
        getOnImageUpload: getDelegatedImageUpload,
        getOnVideoUpload: getDelegatedImageUpload,
        mentionTranslations,
        renderTaskMention,
        readOnly,
        citations: Boolean(citations),
      }),
      // Migrate inline images to block-level for backward compatibility
      content: allowCollaboration
        ? undefined
        : migrateInlineImagesToBlock(content),
      editable: !readOnly,
      immediatelyRender: false,
      editorProps: {
        attributes: editorAttributes,
        handleDOMEvents: editorExitDomEvents,
        handleKeyDown: (view, event) => {
          if (handleEditorExitKeys(view, event)) return true;

          // Prevent Ctrl+Enter / Cmd+Enter from creating a new line
          // Let the parent component handle the save action
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            return true;
          }

          if (handlePlainEnterFallback(view, event)) {
            return true;
          }

          const { state, dispatch } = view;
          const { selection } = state;
          const { $from } = selection;

          // Handle Backspace
          if (event.key === 'Backspace' && onArrowUpRef.current) {
            // If there's a text selection, let default behavior handle deletion
            if (!selection.empty) {
              return false;
            }

            console.log('Backspace at pos:', $from.pos);

            // Check if we're on the first line
            const coordsAtCursor = view.coordsAtPos($from.pos);
            const coordsAtStart = view.coordsAtPos(1);
            const isOnFirstLine =
              coordsAtCursor &&
              coordsAtStart &&
              Math.abs(coordsAtCursor.top - coordsAtStart.top) < 5;

            console.log('Is on first line:', isOnFirstLine);

            if (isOnFirstLine) {
              const firstChild = state.doc.firstChild;
              console.log('First child:', {
                type: firstChild?.type.name,
                text: firstChild?.textContent,
                isEmpty: firstChild?.textContent.trim() === '',
                nodeSize: firstChild?.nodeSize,
              });

              // If cursor is at the absolute start (position 1)
              if ($from.pos === 1) {
                const firstChild = state.doc.firstChild;

                // If first line is empty and there's a second line, delete the empty line
                if (firstChild && firstChild.textContent.trim() === '') {
                  const secondChild = state.doc.maybeChild(1);
                  if (secondChild) {
                    console.log(
                      'Empty first line - manually deleting via commands'
                    );
                    event.preventDefault();

                    // Use commands to delete the node
                    const tr = state.tr;
                    const nodeSize = firstChild.nodeSize;

                    // Delete from position 0 to end of first child (including the node itself)
                    tr.delete(0, nodeSize);

                    // Dispatch and trigger onChange manually
                    dispatch(tr);

                    // Manually trigger onChange since we're in handleKeyDown
                    if (!readOnly && onChangeRef.current) {
                      const newJson = tr.doc.toJSON();
                      onChangeRef.current(hasContent(newJson) ? newJson : null);
                    }

                    return true;
                  }
                }

                // If first line is NOT empty, go to title
                console.log('Non-empty first line - going to title');
                event.preventDefault();
                onArrowUpRef.current();
                return true;
              }
            }
          }

          // Handle ArrowUp when on the first line
          if (event.key === 'ArrowUp' && onArrowUpRef.current) {
            // Try to resolve a position one line up by checking textBetween
            // If we're at the very start of the document (pos 1), go to title
            if ($from.pos === 1) {
              event.preventDefault();
              onArrowUpRef.current(0); // At the start, offset is 0
              return true;
            }

            // Check if we're in a position where up arrow won't move us
            // This happens when we're on the first line of the first block
            const coordsAtCursor = view.coordsAtPos($from.pos);
            const coordsAtStart = view.coordsAtPos(1);

            // If cursor is on the same line as the start, go to title
            if (
              coordsAtCursor &&
              coordsAtStart &&
              Math.abs(coordsAtCursor.top - coordsAtStart.top) < 5
            ) {
              event.preventDefault();

              // Calculate character offset from start of the first line
              // Position 1 is the start of the document, $from.pos is current cursor
              // Since we're on the first line, the offset is simply the distance from position 1
              const offset = $from.pos - 1;

              onArrowUpRef.current(offset);
              return true;
            }
          }

          // Handle ArrowLeft when at the very start of the document
          if (event.key === 'ArrowLeft' && onArrowLeftRef.current) {
            // If we're at position 1 (start of document), go back to title
            if ($from.pos === 1) {
              event.preventDefault();
              onArrowLeftRef.current();
              return true;
            }
          }

          if (handleListIndentation(view, event)) return true;

          return false;
        },
      },
      onCreate: ({ editor }) => {
        if (externalEditorRef) {
          externalEditorRef.current = editor;
        }
        onEditorReady?.(editor);
      },
      onUpdate: ({ editor }) => {
        const currentJson = editor.getJSON();
        const normalizedContent = hasContent(currentJson) ? currentJson : null;

        if (!readOnly) {
          onImmediateChangeRef.current?.(normalizedContent);
        }

        // Don't call onChange when using collaboration - Yjs doc is the source of truth
        if (!readOnly && !allowCollaboration) {
          debouncedOnChange(currentJson);
        }
      },
      // Rebuild the editor when the Yjs document binding changes, so the
      // Collaboration extension is attached at creation time. `yjsDoc` is
      // identity-stable (memoized in useYjsCollaboration), so a plain
      // non-collaborative editor never recreates.
    },
    [collaborationDoc]
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed || !allowCollaboration || !yjsProvider) {
      return;
    }
    return observeCollaborationCarets(editor.view.dom, yjsProvider.awareness);
  }, [editor, allowCollaboration, yjsProvider]);

  useEffect(() => {
    if (
      !editor ||
      editor.isDestroyed ||
      !allowCollaboration ||
      !yjsProvider ||
      !collaborationUser
    ) {
      return;
    }

    yjsProvider.awareness.setLocalStateField('user', collaborationUser);
    (
      editor.commands as {
        updateUser?: (attributes: typeof collaborationUser) => boolean;
      }
    ).updateUser?.(collaborationUser);
  }, [editor, allowCollaboration, yjsProvider, collaborationUser]);

  // useEditor keeps options from creation when its dependency array is stable.
  // Sync the DOM classes too: setEditable alone leaves sync-time pointer blockers.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setOptions({
      editorProps: {
        ...editor.options.editorProps,
        attributes: editorAttributes,
      },
    });
    editor.setEditable(!readOnly, false);
  }, [editor, readOnly, editorAttributes]);

  // Update editor content when the content prop changes externally
  useEffect(() => {
    if (!editor || editor.isDestroyed || allowCollaboration) return;

    // Skip sync if we're in a programmatic update (e.g., after converting text to task)
    // This prevents the effect from reverting editor content before state update propagates
    if (isProgrammaticUpdateRef.current) {
      isProgrammaticUpdateRef.current = false;
      hasDeferredExternalContentRef.current = false;
      deferredExternalContentRef.current = null;
      deferredEditorSnapshotRef.current = null;
      return;
    }

    if (editor.isFocused) {
      if (!hasDeferredExternalContentRef.current) {
        deferredEditorSnapshotRef.current = serializeEditorContent(
          editor.getJSON()
        );
      }
      hasDeferredExternalContentRef.current = true;
      deferredExternalContentRef.current = content;
      return;
    }

    hasDeferredExternalContentRef.current = false;
    deferredExternalContentRef.current = null;
    deferredEditorSnapshotRef.current = null;
    syncEditorContent(editor, content);
  }, [editor, content, allowCollaboration]);

  useEffect(() => {
    if (!editor || allowCollaboration) return;

    const syncDeferredContent = () => {
      if (editor.isDestroyed || !hasDeferredExternalContentRef.current) return;

      hasDeferredExternalContentRef.current = false;
      const deferredContent = deferredExternalContentRef.current;
      const deferredEditorSnapshot = deferredEditorSnapshotRef.current;
      deferredExternalContentRef.current = null;
      deferredEditorSnapshotRef.current = null;

      if (
        deferredEditorSnapshot !== null &&
        serializeEditorContent(editor.getJSON()) !== deferredEditorSnapshot
      ) {
        return;
      }

      syncEditorContent(editor, deferredContent);
    };

    editor.on('blur', syncDeferredContent);

    return () => {
      editor.off('blur', syncDeferredContent);
    };
  }, [editor, allowCollaboration]);

  // Handle initial cursor positioning when focusing from title
  useEffect(() => {
    if (
      editor &&
      initialCursorOffset !== null &&
      initialCursorOffset !== undefined
    ) {
      // Use requestAnimationFrame to ensure editor is fully ready
      requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        try {
          const doc = editor.state.doc;
          const firstNode = doc.firstChild;

          if (firstNode) {
            // Calculate position: 1 (start of doc) + offset within first line
            // Cap it at the length of the first text node
            const firstTextLength = firstNode.textContent.length;
            const actualOffset = Math.min(initialCursorOffset, firstTextLength);
            const newPos = Math.max(
              1,
              Math.min(1 + actualOffset, doc.content.size - 1)
            );

            // Create a text selection at the target position
            const tr = editor.state.tr.setSelection(
              TextSelection.near(doc.resolve(newPos))
            );
            editor.view.dispatch(tr);
          }
        } catch (error) {
          console.error('Error setting cursor position:', error);
        }
      });
    }
  }, [editor, initialCursorOffset]);

  // Expose flush method via ref - returns current content
  useEffect(() => {
    if (!flushPendingRef || !editor) return;

    flushPendingRef.current = () => {
      // When using collaboration, get content directly from editor (which reflects Yjs state)
      if (allowCollaboration) {
        const currentContent = editor.getJSON();
        return hasContent(currentContent) ? currentContent : null;
      }

      // Mark that we're doing a programmatic update to skip content sync
      isProgrammaticUpdateRef.current = true;

      // Get current editor content
      const currentContent = editor.getJSON();
      const finalContent = hasContent(currentContent) ? currentContent : null;

      // Use flushSync to ensure state update happens synchronously
      // This prevents React from batching and potentially re-rendering
      // with stale content prop before the update propagates
      flushSync(() => {
        onChangeRef.current?.(finalContent);
      });

      // Cancel any pending debounced changes since we've already synced
      if (debouncedOnChangeRef.current) {
        debouncedOnChangeRef.current.cancel();
      }

      // Return the content so caller can use it immediately
      return finalContent;
    };
  }, [editor, flushPendingRef, allowCollaboration]);

  // Track whether the fixed toolbar is visible in the viewport.
  // When it is, we suppress the floating BubbleMenu to avoid duplication.
  const fixedToolbarRef = useRef<HTMLDivElement>(null);
  const slashCommands = useSlashCommandsEnabled();
  // Mirrors focus-within for the toolbar handlers below. A ref (not state)
  // because the listeners are attached once and read it at event time.
  const hasFocusWithinRef = useRef(false);
  const [fixedToolbarVisible, setFixedToolbarVisible] = useState(true);

  useEffect(() => {
    const el = fixedToolbarRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setFixedToolbarVisible(entry.isIntersecting);
      },
      { threshold: 0.5 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // `isolate` keeps the sticky toolbar's z-index inside the editor, so the
  // app shell's sidebar, drawer and top bar always paint above it.
  return (
    <div
      className={
        fillHeight
          ? 'group relative isolate flex min-h-full flex-col'
          : 'group relative isolate h-full'
      }
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          hasFocusWithinRef.current = false;
        }
      }}
      onFocusCapture={() => {
        hasFocusWithinRef.current = true;
      }}
      onMouseDown={(event) => {
        // While the toolbar is hidden, a press on the editor's own padding lands
        // here. Put the caret in the text rather than swallowing it.
        if (!revealToolbarOnFocus || hasFocusWithinRef.current || !editor) {
          return;
        }

        if (event.target !== event.currentTarget) return;

        event.preventDefault();
        if (editor.isDestroyed) return;
        editor.commands.focus();
      }}
    >
      <CitationScope editor={editor} config={citations} readOnly={readOnly}>
        {!readOnly && (
          <FixedToolbar
            ref={fixedToolbarRef}
            className={
              revealToolbarOnFocus
                ? REVEAL_TOOLBAR_ON_FOCUS_CLASS_NAME
                : undefined
            }
            editor={editor}
            workspaceId={workspaceId}
            onImageUpload={onImageUpload}
            onConvertToTask={onConvertToTask}
            leadingContent={
              citations ? (
                <>
                  <CitationToolbarButton />
                  {toolbarLeadingContent}
                </>
              ) : (
                toolbarLeadingContent
              )
            }
            toolsLabel={toolbarToolsLabel}
            toggleBlockLabel={toggleBlockLabel}
            copyLabels={copyLabels}
          />
        )}
        {!readOnly && (
          <ToolBar
            editor={editor}
            fixedToolbarVisible={fixedToolbarVisible}
            allowEmbeds={allowEmbeds}
            saveButtonLabel={saveButtonLabel}
            savedButtonLabel={savedButtonLabel}
            workspaceId={workspaceId}
            onImageUpload={onImageUpload}
            onConvertToTask={onConvertToTask}
            toggleBlockLabel={toggleBlockLabel}
          />
        )}
        {!readOnly && slashCommands && editor && <SlashMenu editor={editor} />}
        {!readOnly && editor && <TableBubbleMenu editor={editor} />}
        {!readOnly && editor && <BlockDragHandle editor={editor} />}
        <TableContextMenu editor={editor} enabled={!readOnly}>
          <EditorContent
            editor={editor}
            className={
              fillHeight
                ? 'flex min-h-0 flex-1 flex-col [&>.ProseMirror]:flex-1'
                : undefined
            }
          />
        </TableContextMenu>
      </CitationScope>
    </div>
  );
}

export { parseEditorMarkdown, serializeEditorMarkdown } from './markdown';

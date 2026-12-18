import { InputRule } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { Color } from '@tiptap/extension-color';
import { Details, DetailsContent } from '@tiptap/extension-details';
import HorizontalRule from '@tiptap/extension-horizontal-rule';
import Link from '@tiptap/extension-link';
import { TaskList } from '@tiptap/extension-list';
import Placeholder from '@tiptap/extension-placeholder';
import Strike from '@tiptap/extension-strike';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle } from '@tiptap/extension-text-style';
import Youtube from '@tiptap/extension-youtube';
import type { Extensions } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { BackgroundColor } from './background-color-extension';
import {
  BibliographyNode,
  CitationKit,
  CitationNode,
} from './citation/citation-nodes';
import {
  renderCollaborationCaret,
  renderCollaborationSelection,
} from './collaboration-carets';
import { ThemeAwareHighlight } from './highlight-extension';
import { CustomImage } from './image-extension';
import { ListConverter } from './list-converter-extension';
import { ListJoin } from './list-join-extension';
import { ListItemBase } from './list-item-extension';
import { MarkdownPaste } from './markdown-paste-extension';
import { Mention, type TaskMentionNodeViewRenderer } from './mention-extension';
import { NodeDrag } from './node-drag-extension';
import { TaskItemCheckbox } from './task-item-checkbox-extension';
import { TextShortcuts } from './text-shortcuts-extension';
import { ToggleBlock, ToggleSummary } from './toggle-block-extension';
import { Video } from './video-extension';

interface EditorExtensionsOptions {
  titlePlaceholder?: string;
  writePlaceholder?: string;
  doc?: Y.Doc;
  provider?: { awareness: Awareness };
  /** User info for CollaborationCaret labels (name shown on remote cursors). */
  collaborationUser?: { id?: string; name: string; color: string };
  onImageUpload?: (file: File) => Promise<string>;
  onVideoUpload?: (file: File) => Promise<string>;
  getOnImageUpload?: () => ((file: File) => Promise<string>) | undefined;
  getOnVideoUpload?: () => ((file: File) => Promise<string>) | undefined;
  /** Translations for mention chip dialogs */
  mentionTranslations?: {
    delete_task?: string;
    delete_task_confirmation?: string | ((name: string) => string);
    cancel?: string;
    deleting?: string;
    set_custom_due_date?: string;
    custom_due_date_description?: string;
    remove_due_date?: string;
    create_new_label?: string;
    create_new_label_description?: string;
    label_name?: string;
    color?: string;
    preview?: string;
    creating?: string;
    create_label?: string;
    create_new_project?: string;
    create_new_project_description?: string;
    project_name?: string;
    create_project?: string;
  };
  renderTaskMention?: TaskMentionNodeViewRenderer;
  readOnly?: boolean;
  /** Adds citation insertion triggers; citation nodes are always registered. */
  citations?: boolean;
}

export function getEditorExtensions({
  titlePlaceholder = 'What is the title?',
  writePlaceholder = 'Write something...',
  doc,
  provider,
  collaborationUser,
  onImageUpload,
  onVideoUpload,
  getOnImageUpload,
  getOnVideoUpload,
  mentionTranslations,
  renderTaskMention,
  readOnly = false,
  citations = false,
}: EditorExtensionsOptions = {}): Extensions {
  return [
    ...(doc
      ? [
          Collaboration.configure({
            document: doc,
            field: 'prosemirror',
          }),
        ]
      : []),
    ...(provider && collaborationUser
      ? [
          CollaborationCaret.configure({
            provider,
            user: collaborationUser,
            render: renderCollaborationCaret,
            selectionRender: renderCollaborationSelection,
          }),
        ]
      : []),
    StarterKit.configure({
      link: false,
      strike: false,
      horizontalRule: false, // Disable default to use custom config
      listItem: false, // Disable default to use draggable version
      undoRedo: doc ? false : undefined,
      bulletList: {
        HTMLAttributes: {
          class: 'list-disc ml-3',
        },
      },
      orderedList: {
        HTMLAttributes: {
          class: 'list-decimal ml-3',
        },
      },
    }),
    HorizontalRule.extend({
      addInputRules() {
        return [
          new InputRule({
            find: /^---$/,
            handler: ({ state, range: _, chain }) => {
              const { $from } = state.selection;

              // Get the position of the paragraph containing "---"
              const paragraphDepth = $from.depth;
              const paragraphPos = $from.before(paragraphDepth);
              const paragraphEndPos = $from.after(paragraphDepth);

              // Replace the entire paragraph with just the horizontal rule
              chain()
                .deleteRange({ from: paragraphPos, to: paragraphEndPos })
                .insertContentAt(paragraphPos, { type: 'horizontalRule' })
                .run();
            },
          }),
        ];
      },
    }),
    TextAlign.configure({
      types: ['heading', 'paragraph'],
    }),
    Placeholder.configure({
      placeholder: ({ node }) => {
        if (node.type.name === 'heading') {
          return titlePlaceholder;
        }
        return writePlaceholder;
      },
      emptyNodeClass: 'is-empty',
    }),
    TextShortcuts,
    MarkdownPaste,
    TextStyle,
    Color,
    BackgroundColor,
    ThemeAwareHighlight,
    Link.configure({
      openOnClick: true,
      autolink: true,
      linkOnPaste: true,
      defaultProtocol: 'https',
      HTMLAttributes: {
        class:
          'text-dynamic-cyan hover:text-dynamic-cyan/80 underline cursor-pointer transition-colors',
        rel: 'noopener noreferrer',
        target: '_blank',
      },
      validate: (href) => {
        // Allow http/https URLs and mailto links
        return /^https?:\/\/.+/.test(href) || /^mailto:.+@.+\..+/.test(href);
      },
      protocols: ['http', 'https', 'mailto'],
      shouldAutoLink: () => {
        // Auto-link URLs but not in code blocks
        return true;
      },
    }),
    Strike,
    Subscript,
    Superscript,
    Details.configure({
      persist: true,
      HTMLAttributes: {
        class: 'toggle-details',
      },
      renderToggleButton: ({ element, isOpen }) => {
        element.className = 'toggle-details-button';
        element.setAttribute(
          'aria-label',
          isOpen ? 'Collapse toggle' : 'Expand toggle'
        );
        element.setAttribute('aria-expanded', String(isOpen));
      },
    }),
    ToggleSummary,
    DetailsContent,
    ToggleBlock,
    // Always registered so cited documents keep their citations in any editor.
    CitationNode,
    BibliographyNode,
    ...(citations && !readOnly ? [CitationKit] : []),
    Mention.configure({
      renderTaskMention,
      translations: mentionTranslations,
    }),
    ListItemBase,
    TaskItemCheckbox,
    TaskList,
    ListConverter,
    ListJoin,
    NodeDrag,
    Table.configure({
      resizable: !readOnly,
      lastColumnResizable: !readOnly,
      allowTableNodeSelection: !readOnly,
      HTMLAttributes: {
        class:
          'border-collapse my-6 w-full overflow-hidden rounded-lg border border-border',
      },
    }),
    TableRow.configure({
      HTMLAttributes: {
        class: 'border-b border-border last:border-0',
      },
    }),
    TableHeader.configure({
      HTMLAttributes: {
        class:
          'relative border-r border-border bg-border/30 px-4 py-3 text-left font-semibold text-foreground last:border-r-0 [&>p]:my-0',
      },
    }),
    TableCell.configure({
      HTMLAttributes: {
        class:
          'relative border-r border-border px-4 py-3 last:border-r-0 [&>p]:my-0 hover:bg-background/50 focus:bg-background/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-dynamic-blue/50 focus-visible:ring-inset',
      },
    }),
    CustomImage({
      onImageUpload,
      onVideoUpload,
      getOnImageUpload,
      getOnVideoUpload,
    }),
    Video({ onVideoUpload, getOnVideoUpload }).configure({
      HTMLAttributes: {
        class: 'rounded-md my-4',
      },
    }),
    Youtube.configure({
      controls: true,
      nocookie: true,
      width: 640,
      height: 360,
      HTMLAttributes: {
        class: 'rounded-md my-4',
        referrerpolicy: 'strict-origin-when-cross-origin',
      },
    }),
  ];
}

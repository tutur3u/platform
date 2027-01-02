'use client';

import {
  type Editor,
  type JSONContent,
  mergeAttributes,
  Node,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import {
  type MessageMedia,
  messageLink,
} from '@tuturuuu/users-core/lib/message-content';
import { useTranslations } from 'next-intl';
import { MessageFile, YouTubeVideo } from './message-content-view';

/** A file or a YouTube video between the paragraphs, with a way to remove it. */
function FileView({ deleteNode, editor, node, selected }: NodeViewProps) {
  const t = useTranslations('parent-portal');
  return (
    <NodeViewWrapper
      className={cn(
        'relative w-fit max-w-full rounded-md',
        node.type.name === 'youtube' && 'w-full max-w-lg',
        selected && 'ring-2 ring-ring'
      )}
      data-drag-handle
    >
      {node.type.name === 'youtube' ? (
        <YouTubeVideo videoId={node.attrs.videoId} />
      ) : (
        <MessageFile {...(node.attrs as MessageMedia['attrs'])} />
      )}
      {editor.isEditable && (
        <Button
          aria-label={t('messages.media.remove')}
          className="absolute top-2 right-2 size-8"
          onClick={() => deleteNode()}
          size="icon"
          variant="secondary"
        >
          <X />
        </Button>
      )}
    </NodeViewWrapper>
  );
}

const data = (name: string) => ({
  default: null,
  parseHTML: (element: HTMLElement) => element.getAttribute(`data-${name}`),
  renderHTML: () => ({}),
});
const edge = (name: string) => ({
  ...data(name),
  parseHTML: (element: HTMLElement) =>
    Number(element.getAttribute(`data-${name}`)),
});

const Media = Node.create({
  name: 'media',
  group: 'file',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    mediaId: data('media-id'),
    kind: data('kind'),
    width: edge('width'),
    height: edge('height'),
  }),
  parseHTML: () => [{ tag: 'figure[data-media-id]' }],
  renderHTML: ({ HTMLAttributes, node }) => [
    'figure',
    mergeAttributes(HTMLAttributes, {
      'data-media-id': node.attrs.mediaId,
      'data-kind': node.attrs.kind,
      'data-width': node.attrs.width,
      'data-height': node.attrs.height,
    }),
  ],
  addNodeView: () => ReactNodeViewRenderer(FileView),
});

const YouTube = Node.create({
  name: 'youtube',
  group: 'file',
  atom: true,
  draggable: true,
  addAttributes: () => ({ videoId: data('youtube-id') }),
  parseHTML: () => [{ tag: 'figure[data-youtube-id]' }],
  renderHTML: ({ HTMLAttributes, node }) => [
    'figure',
    mergeAttributes(HTMLAttributes, {
      'data-youtube-id': node.attrs.videoId,
    }),
  ],
  addNodeView: () => ReactNodeViewRenderer(FileView),
});

// Files are a group of their own, so they never end up inside a list.
const Document = Node.create({
  name: 'doc',
  topNode: true,
  content: '(block | file)+',
});

/** Only what a message can have; message-content.ts refuses the rest. */
export const messageExtensions = [
  Document,
  StarterKit.configure({
    document: false,
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    strike: false,
    heading: { levels: [2] },
    link: {
      autolink: true,
      defaultProtocol: 'https',
      isAllowedUri: (url) => messageLink(url) !== null,
      openOnClick: false,
    },
  }),
  Media,
  YouTube,
];

/**
 * Puts a file after the paragraph or list the cursor is in, or in place of an
 * empty line, with room to go on writing below it.
 */
export function insertFile(editor: Editor, node: JSONContent) {
  const { $to, to } = editor.state.selection;
  const block = $to.depth > 0 ? $to.node(1) : null;
  const empty = block?.type.name === 'paragraph' && block.content.size === 0;
  const after = $to.depth > 0 ? $to.after(1) : to;
  const at = empty ? { from: $to.before(1), to: after } : after;
  const last = after >= editor.state.doc.content.size;
  editor
    .chain()
    .insertContentAt(at, last ? [node, { type: 'paragraph' }] : node)
    .focus()
    .run();
}

/** Takes out a file whose upload failed, wherever it was moved to since. */
export function removeFile(editor: Editor, mediaId: string) {
  if (editor.isDestroyed) return;
  const { doc, tr } = editor.state;
  doc.descendants((node, position) => {
    if (node.type.name === 'media' && node.attrs.mediaId === mediaId) {
      const from = tr.mapping.map(position);
      tr.delete(from, from + node.nodeSize);
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr);
}

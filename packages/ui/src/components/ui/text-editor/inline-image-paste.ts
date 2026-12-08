import {
  Fragment,
  type Node as ProseMirrorNode,
  Slice,
} from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { toast } from '@tuturuuu/ui/sonner';
import { formatBytes, MAX_IMAGE_SIZE } from './media-utils';
import { getUploadErrorMessage } from './upload-errors';
import { dispatchIfOpen } from './upload-placeholder';

type UploadHandler = (file: File) => Promise<string>;

// Applied to a parsed `src` value, never to markup.
const INLINE_SRC = /^\s*data:(image\/[\w.+-]+)(?:;[^;,]*)*;base64,/iu;
const REJECTED = 'upload-rejected:';

function toImageFile(type: string, base64: string, name: string): File | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const extension = type.slice('image/'.length).split('+')[0];
    return new File([bytes], `${name}.${extension}`, { type });
  } catch {
    return null;
  }
}

/**
 * Pasted or dropped HTML can carry an image as a base64 `data:` URL, which
 * would be stored in the document and push it past its sync limit. The parsed
 * image gets a short `blob:` preview address instead, replaced once the upload
 * finishes. Only the address changes, so the pasted structure and the image's
 * place survive, including through collaborative edits made during the upload.
 *
 * Only content parsed from HTML is touched: internal drag-moves skip the HTML
 * hook, so images already in a document are left alone.
 */
export function createInlineImagePastePlugin(
  getOnImageUpload: () => UploadHandler | undefined
): Plugin {
  // Preview address to uploaded address; `null` marks a failed upload. Entries
  // stay so that redo or a copied preview resolves the same way.
  const settled = new Map<string, string | null>();
  let currentView: EditorView | null = null;
  let count = 0;
  let fromHtml = false;

  const apply = () => {
    const view = currentView;
    if (!view || view.isDestroyed || settled.size === 0) return;

    const tr = view.state.tr;
    view.state.doc.descendants((node, pos) => {
      const url = settled.get(node.attrs.src);
      if (url === undefined) return;
      const at = tr.mapping.map(pos);
      if (url === null) tr.delete(at, at + node.nodeSize);
      else tr.setNodeMarkup(at, undefined, { ...node.attrs, src: url });
    });
    if (tr.docChanged) {
      dispatchIfOpen(view, tr.setMeta('addToHistory', false));
    }
  };

  const upload = async (
    preview: string,
    file: File,
    handler: UploadHandler
  ) => {
    try {
      settled.set(preview, await handler(file));
    } catch (error) {
      console.error('Failed to upload pasted image:', file.name, error);
      toast.error('Failed to upload image', {
        description: getUploadErrorMessage(error, 'Please try again.'),
      });
      settled.set(preview, null);
    }
    apply();
  };

  // The address that stands in for an inline image while it uploads. A refused
  // image gets one that is already settled as failed, so it is removed.
  const previewFor = (type: string, base64: string): string => {
    count += 1;
    const file = toImageFile(type, base64, `pasted-image-${count}`);
    const handler = getOnImageUpload();

    if (file && handler && file.size <= MAX_IMAGE_SIZE) {
      const preview = URL.createObjectURL(file);
      void upload(preview, file, handler);
      return preview;
    }

    if (file && !handler) {
      toast.error('Insufficient permissions', {
        description:
          'You do not have permission to upload images in this editor.',
      });
    } else if (file) {
      toast.error('Image too large', {
        description: `"${file.name}" exceeds the ${formatBytes(MAX_IMAGE_SIZE)} upload limit.`,
      });
    }
    const rejected = `${REJECTED}${count}`;
    settled.set(rejected, null);
    return rejected;
  };

  const withPreviews = (fragment: Fragment): Fragment => {
    const nodes: ProseMirrorNode[] = [];
    fragment.forEach((node) => {
      const src: unknown = node.attrs.src;
      const match =
        (node.type.name === 'imageResize' || node.type.name === 'image') &&
        typeof src === 'string'
          ? INLINE_SRC.exec(src)
          : null;
      if (match) {
        const preview = previewFor(
          (match[1] ?? '').toLowerCase(),
          (src as string).slice(match[0].length)
        );
        nodes.push(
          node.type.create(
            { ...node.attrs, src: preview },
            node.content,
            node.marks
          )
        );
      } else {
        nodes.push(node.isLeaf ? node : node.copy(withPreviews(node.content)));
      }
    });
    return Fragment.fromArray(nodes);
  };

  return new Plugin({
    key: new PluginKey('inlineImagePastePlugin'),
    view: (view) => {
      currentView = view;
      return {
        // A dispatch inside the update would run while the collaboration
        // binding is applying its own change, which then never syncs the swap.
        update: () => {
          if (settled.size > 0) queueMicrotask(apply);
        },
        destroy: () => {
          currentView = null;
        },
      };
    },
    props: {
      transformPastedHTML: (html) => {
        fromHtml = true;
        queueMicrotask(() => {
          fromHtml = false;
        });
        return html;
      },
      transformPasted: (slice) => {
        if (!fromHtml) return slice;
        fromHtml = false;
        return new Slice(
          withPreviews(slice.content),
          slice.openStart,
          slice.openEnd
        );
      },
    },
  });
}

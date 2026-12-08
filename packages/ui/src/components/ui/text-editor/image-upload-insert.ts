import type { EditorView } from '@tiptap/pm/view';
import { toast } from '@tuturuuu/ui/sonner';
import { formatBytes, getImageDimensions, MAX_IMAGE_SIZE } from './media-utils';
import { getKnownUploadErrorKey, getUploadErrorMessage } from './upload-errors';
import {
  dispatchIfOpen,
  findUploadPlaceholder,
  generateUploadId,
  imageUploadPlaceholderPluginKey,
} from './upload-placeholder';

export type ImageSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

// Size presets in pixels (will be calculated based on editor width)
export const SIZE_PERCENTAGES: Record<ImageSize, number> = {
  xs: 25, // 25% of editor width
  sm: 40, // 40%
  md: 60, // 60% (default)
  lg: 80, // 80%
  xl: 100, // 100% (full width)
};

/**
 * Calculate the best preset width for an image based on its natural dimensions
 * This ensures pasted/dropped images don't get snapped on first click
 */
export function calculatePresetWidth(
  naturalWidth: number,
  containerWidth: number
): number {
  // If image is smaller than the smallest preset (25%), use its natural width
  const smallestPreset = (SIZE_PERCENTAGES.xs / 100) * containerWidth;
  if (naturalWidth <= smallestPreset) {
    return naturalWidth;
  }

  // Find the best preset that fits the image without upscaling
  const presetSizes: ImageSize[] = ['xs', 'sm', 'md', 'lg', 'xl'];

  for (const size of presetSizes) {
    const presetWidth = (SIZE_PERCENTAGES[size] / 100) * containerWidth;
    if (naturalWidth <= presetWidth) {
      // Use this preset as it fits the image
      return presetWidth;
    }
  }

  // Image is larger than all presets, use the largest (xl = 100%)
  return containerWidth;
}

/** Uploads each image and inserts its URL at `pos`, one after another. */
export async function uploadImagesAt(
  view: EditorView,
  images: File[],
  pos: number,
  getOnImageUpload: () => ((file: File) => Promise<string>) | undefined
): Promise<void> {
  // Get container width for sizing calculations
  const editorElement = view.dom as HTMLElement;
  const containerWidth =
    editorElement.querySelector('.ProseMirror')?.clientWidth ||
    editorElement.clientWidth ||
    800;
  let currentPos = pos;

  // Process all images sequentially
  for (const image of images) {
    const uploadId = generateUploadId();

    try {
      // Validate file size (max 5MB for images)
      if (image.size > MAX_IMAGE_SIZE) {
        console.error('Image size must be less than 5MB:', image.name);
        toast.error('Image too large', {
          description: `"${image.name}" exceeds the ${formatBytes(MAX_IMAGE_SIZE)} upload limit.`,
        });
        continue;
      }

      // Get image natural dimensions before upload
      const dimensions = await getImageDimensions(image);

      // Calculate display dimensions
      const displayWidth = calculatePresetWidth(
        dimensions.width,
        containerWidth
      );
      const aspectRatio = dimensions.height / dimensions.width;
      const displayHeight = displayWidth * aspectRatio;

      // Add loading placeholder
      const placeholderTr = view.state.tr;
      placeholderTr.setMeta(imageUploadPlaceholderPluginKey, {
        add: {
          id: uploadId,
          pos: currentPos,
          width: displayWidth,
          height: displayHeight,
          type: 'image' as const,
        },
      });
      if (!dispatchIfOpen(view, placeholderTr)) return;

      const currentOnImageUpload = getOnImageUpload();
      if (!currentOnImageUpload) {
        throw Object.assign(new Error('Upload handler unavailable'), {
          code: 'INSUFFICIENT_PERMISSIONS',
        });
      }
      const url = await currentOnImageUpload(image);

      // Get fresh state after upload
      const currentState = view.state;
      const imageNode = currentState.schema.nodes.imageResize;

      if (!imageNode) {
        console.error(
          'Image node not found. Available nodes:',
          Object.keys(currentState.schema.nodes)
        );
        // Remove placeholder on error
        const removeTr = view.state.tr;
        removeTr.setMeta(imageUploadPlaceholderPluginKey, {
          remove: { id: uploadId },
        });
        if (!dispatchIfOpen(view, removeTr)) return;
        continue;
      }

      // Find the placeholder position (may have shifted)
      const placeholder = findUploadPlaceholder(
        view.state,
        uploadId,
        imageUploadPlaceholderPluginKey
      );
      const insertPos = placeholder?.pos ?? currentPos;

      // Remove placeholder and insert actual image
      const finalTr = view.state.tr;
      finalTr.setMeta(imageUploadPlaceholderPluginKey, {
        remove: { id: uploadId },
      });

      // Create and insert the image node
      const node = imageNode.create({
        src: url,
        width: displayWidth,
      });

      finalTr.insert(insertPos, node);
      if (!dispatchIfOpen(view, finalTr)) return;

      // Update position for next insertion
      currentPos = insertPos + node.nodeSize;
    } catch (error) {
      console.error('Failed to upload pasted image:', image.name, error);
      const errorKey = getKnownUploadErrorKey(error);
      toast.error(
        errorKey === 'insufficient_permissions'
          ? 'Insufficient permissions'
          : 'Failed to upload image',
        {
          description: getUploadErrorMessage(error, 'Please try again.'),
        }
      );
      // Remove placeholder on error
      const removeTr = view.state.tr;
      removeTr.setMeta(imageUploadPlaceholderPluginKey, {
        remove: { id: uploadId },
      });
      if (!dispatchIfOpen(view, removeTr)) return;
    }
  }
}

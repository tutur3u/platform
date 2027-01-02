import {
  MESSAGE_LIMITS,
  MESSAGE_MEDIA_TYPES,
  type MessageMediaKind,
} from '@tuturuuu/users-core/lib/message-content';

/** Wide enough for any phone, and a tenth of a camera's file. */
const MAX_EDGE = 2048;
const MAX_PIXELS = 100_000_000;
const TIMEOUT_MS = 20_000;

/** Named as the strings under `messages.media`. */
export type FileProblem =
  | 'bad_image'
  | 'bad_video'
  | 'image_size'
  | 'video_size'
  | 'image_limit'
  | 'video_limit'
  | 'youtube_limit'
  | 'storage_full'
  | 'failed';

export class MessageFileError extends Error {
  constructor(readonly problem: FileProblem) {
    super(problem);
    this.name = 'MessageFileError';
  }
}

export type PreparedFile = {
  file: File;
  kind: MessageMediaKind;
  width: number;
  height: number;
};

const includes = (types: readonly string[], type: string) =>
  types.includes(type);

export const kindOf = (file: File): MessageMediaKind =>
  file.type.startsWith('video/') ? 'video' : 'image';

/** Size on the page after the camera's rotation, never enlarged. */
export function fitted(width: number, height: number) {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Drawn again at phone size. That makes the file small for parents on mobile
 * data and drops what a camera adds to it, such as the place. A GIF is kept,
 * because drawing it would stop it from moving.
 */
async function prepareImage(file: File): Promise<PreparedFile> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new MessageFileError('bad_image');
  }
  try {
    if (image.width * image.height > MAX_PIXELS) {
      throw new MessageFileError('image_size');
    }
    const { height, width } = fitted(image.width, image.height);
    let ready = file;
    if (file.type !== 'image/gif') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new MessageFileError('bad_image');
      context.drawImage(image, 0, 0, width, height);
      // Only these two can be see-through. A browser that cannot write WebP
      // writes PNG instead.
      const clear = file.type === 'image/png' || file.type === 'image/webp';
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, clear ? 'image/webp' : 'image/jpeg', 0.85)
      );
      if (!blob) throw new MessageFileError('bad_image');
      ready = new File([blob], 'image', { type: blob.type });
    }
    if (!includes(MESSAGE_MEDIA_TYPES.image, ready.type)) {
      throw new MessageFileError('bad_image');
    }
    if (ready.size > MESSAGE_LIMITS.imageBytes) {
      throw new MessageFileError('image_size');
    }
    return { file: ready, kind: 'image', width, height };
  } finally {
    image.close();
  }
}

/** Refuses a video this browser cannot play: a phone might not either. */
async function prepareVideo(file: File): Promise<PreparedFile> {
  if (!includes(MESSAGE_MEDIA_TYPES.video, file.type)) {
    throw new MessageFileError('bad_video');
  }
  if (file.size > MESSAGE_LIMITS.videoBytes) {
    throw new MessageFileError('video_size');
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new MessageFileError('bad_video'));
      const timer = setTimeout(fail, TIMEOUT_MS);
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        if (video.videoWidth > 0) resolve();
        else fail();
      };
      video.onerror = () => {
        clearTimeout(timer);
        fail();
      };
      video.src = url;
    });
    return {
      file,
      kind: 'video',
      ...fitted(video.videoWidth, video.videoHeight),
    };
  } finally {
    video.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export const prepareFile = (file: File) =>
  kindOf(file) === 'video' ? prepareVideo(file) : prepareImage(file);

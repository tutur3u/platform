import {
  type GenerateWorkspaceWorldDraftPayload,
  generateWorkspaceWorldDraft,
  type WorkspaceWorldGenerationResult,
} from '@tuturuuu/internal-api/worlds';
import type { World } from '@tuturuuu/worlds';
import { generationLimits } from '@tuturuuu/worlds/generation';
import { worldsProviderLimits } from '@/lib/worlds/generation/adapter';

type MediaType = NonNullable<
  GenerateWorkspaceWorldDraftPayload['attachment']
>['mediaType'];

export type GenerationAttachment = {
  name: string;
  mediaType: MediaType;
  data: string;
};

export type AttachmentError =
  | 'attachment_type'
  | 'attachment_size'
  | 'attachment_encoding';

export type GenerationFailure = Exclude<
  WorkspaceWorldGenerationResult['status'],
  'ok'
>;

export type GenerationState =
  | { kind: 'idle' | 'generating' }
  | { kind: 'failed'; reason: GenerationFailure }
  | { kind: 'ready'; world: World };

export const instructionLimit = generationLimits.instructionLength;
export const attachmentAccept =
  'image/png,text/plain,text/markdown,text/csv,application/json,.txt,.md,.csv,.json';
export const attachmentLimitsKb = {
  image: worldsProviderLimits.imageBytes / 1024,
  text: worldsProviderLimits.textBytes / 1024,
};

const textTypes = new Set<MediaType>([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
]);
const textExtensions: Record<string, MediaType> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
};

/** Mirrors the generation route: PNG up to the image limit, UTF-8 text up to the text limit. */
export function classifyAttachment(file: {
  name: string;
  type: string;
  size: number;
}): { status: 'ok'; mediaType: MediaType } | { status: AttachmentError } {
  const type = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mediaType: MediaType | undefined =
    type === 'image/png'
      ? 'image/png'
      : textTypes.has(type as MediaType)
        ? (type as MediaType)
        : type
          ? undefined
          : textExtensions[extension];
  if (!mediaType) return { status: 'attachment_type' };
  const limit =
    mediaType === 'image/png'
      ? worldsProviderLimits.imageBytes
      : worldsProviderLimits.textBytes;
  return file.size > 0 && file.size <= limit
    ? { status: 'ok', mediaType }
    : { status: 'attachment_size' };
}

function readBytes(file: File) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export async function readAttachment(
  file: File
): Promise<GenerationAttachment | AttachmentError> {
  const check = classifyAttachment(file);
  if (check.status !== 'ok') return check.status;
  const { mediaType } = check;
  const bytes = await readBytes(file);
  if (mediaType !== 'image/png') {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return 'attachment_encoding';
    }
  }
  return {
    name: file.name,
    mediaType,
    data: toBase64(bytes),
  };
}

/** Sends one generation request; transport failures surface as `unavailable`. */
export async function requestGeneration(
  wsId: string,
  worldId: string,
  instruction: string,
  attachment: GenerationAttachment | null
): Promise<GenerationState> {
  try {
    const result = await generateWorkspaceWorldDraft(wsId, {
      requestId: crypto.randomUUID(),
      worldId,
      instruction,
      ...(attachment && {
        attachment: { mediaType: attachment.mediaType, data: attachment.data },
      }),
    });
    return result.status === 'ok'
      ? { kind: 'ready', world: result.draft }
      : { kind: 'failed', reason: result.status };
  } catch {
    return { kind: 'failed', reason: 'unavailable' };
  }
}

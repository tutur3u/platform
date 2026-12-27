import {
  containsPoint,
  objectBounds,
  type World,
  type WorldObject,
} from '@tuturuuu/worlds';
import {
  type GenerationFailure,
  generationLimits,
} from '@tuturuuu/worlds/generation';

export const geometryFields = [
  'x',
  'z',
  'width',
  'depth',
  'elevation',
] as const;
export type GeometryField = (typeof geometryFields)[number];
export const headings = [0, 90, 180, 270] as const;

export type GeometryInput = Record<GeometryField | 'heading', string>;

export type GeometryResult =
  | { status: 'invalid_numbers' | 'outside_bounds' }
  | { status: 'valid'; object: WorldObject };

export function readGeometryForm(form: FormData): GeometryInput {
  const read = (field: string) => String(form.get(field) ?? '');
  return {
    x: read('x'),
    z: read('z'),
    width: read('width'),
    depth: read('depth'),
    elevation: read('elevation'),
    heading: read('heading'),
  };
}

function readNumber(value: string) {
  return value.trim() ? Number(value) : Number.NaN;
}

/** Mirrors the server draft validation so invalid edits never leave the page. */
export function validateGeometry(
  input: GeometryInput,
  object: WorldObject,
  bounds: World['bounds']
): GeometryResult {
  const [x, z, width, depth, elevation] = geometryFields.map((field) =>
    readNumber(input[field])
  ) as [number, number, number, number, number];
  const heading = headings.find((angle) => String(angle) === input.heading);
  if (
    ![x, z, width, depth, elevation].every(Number.isFinite) ||
    width <= 0 ||
    depth <= 0 ||
    elevation < 0 ||
    heading === undefined
  ) {
    return { status: 'invalid_numbers' };
  }
  const next = { ...object, x, z, width, depth, elevation, heading };
  const { min, max } = objectBounds(next);
  if (!containsPoint(bounds, min) || !containsPoint(bounds, max)) {
    return { status: 'outside_bounds' };
  }
  return { status: 'valid', object: next };
}

export type StudioDraft = { revision: number; world: World };

/** Outcome of an optimistic-revision save, as reported by the draft API. */
export type StudioSaveResult =
  | { status: 'ok'; draft: StudioDraft }
  | { status: 'stale'; draft: StudioDraft }
  | { status: 'invalid' | 'unavailable' | 'forbidden' };

export type StudioSaveState =
  | { kind: 'idle' | 'saving' | 'saved' | 'invalid' | 'unavailable' }
  | { kind: 'forbidden' }
  | { kind: 'stale'; latest: StudioDraft };

/** Saving, a pending conflict and missing permission all lock the form. */
export function isLocked(state: StudioSaveState) {
  return (
    state.kind === 'saving' ||
    state.kind === 'stale' ||
    state.kind === 'forbidden'
  );
}

export function settleSave(
  draft: StudioDraft,
  result: StudioSaveResult
): { draft: StudioDraft; state: StudioSaveState } {
  switch (result.status) {
    case 'ok':
      return { draft: result.draft, state: { kind: 'saved' } };
    case 'stale':
      return { draft, state: { kind: 'stale', latest: result.draft } };
    default:
      return { draft, state: { kind: result.status } };
  }
}

/**
 * The draft API replaces every saved override with the objects it receives, so a
 * preview is merged over the current draft. A preview naming an object the draft
 * does not have is invalid, because that object cannot be saved.
 */
export async function savePreview(
  draft: StudioDraft,
  preview: World,
  save: (input: {
    revision: number;
    objects: WorldObject[];
  }) => Promise<StudioSaveResult>
): Promise<StudioSaveResult> {
  const changes = new Map(preview.objects.map((object) => [object.id, object]));
  const objects = draft.world.objects.map((object) => {
    const next = changes.get(object.id);
    changes.delete(object.id);
    return next ?? object;
  });
  if (changes.size > 0) return { status: 'invalid' };
  return save({ revision: draft.revision, objects });
}

export type AttachmentKind = 'image' | 'file';

export type AttachmentCheck =
  | { status: 'ok'; kind: AttachmentKind }
  | { status: 'type' | 'size' };

export const attachmentAccept = 'image/png,text/plain,text/markdown,.txt,.md';
export const attachmentMegabytes = generationLimits.assetBytes / (1024 * 1024);

/** Checks type and size from file metadata; text still needs `isUtf8`. */
export function checkAttachment(file: {
  name: string;
  type: string;
  size: number;
}): AttachmentCheck {
  if (file.size <= 0 || file.size > generationLimits.assetBytes) {
    return { status: 'size' };
  }
  if (file.type === 'image/png') return { status: 'ok', kind: 'image' };
  const textType = file.type === 'text/plain' || file.type === 'text/markdown';
  const textName = !file.type && /\.(txt|md)$/i.test(file.name);
  return textType || textName
    ? { status: 'ok', kind: 'file' }
    : { status: 'type' };
}

export function isUtf8(bytes: Uint8Array) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export type StudioGenerationState =
  | { status: 'idle' | 'dispatching' | 'running' | 'cancelled' }
  | { status: 'insufficient-credits' }
  | { status: 'failed'; reason: GenerationFailure | 'unavailable' }
  | { status: 'preview'; draft: World };

export type StudioCredits = { remaining: number; cost: number };

export function canAfford(credits: StudioCredits | null | undefined) {
  return !credits || credits.remaining >= credits.cost;
}

export const instructionLimit = generationLimits.instructionLength;

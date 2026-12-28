import {
  type GenerateWorkspaceWorldDraftPayload,
  generateWorkspaceWorldDraft,
  getWorkspaceWorldDraft,
  saveWorkspaceWorldDraft,
  type WorkspaceWorldGenerationResult,
} from '@tuturuuu/internal-api/worlds';
import type { WorldObject } from '@tuturuuu/worlds';
import type { StudioAttachment } from '../components/studio/StudioAttachmentField.tsx';
import type { StudioGenerationState } from '../components/studio/studio-state.ts';
import type { WorldsDataSource } from './worlds-data.ts';
import { WorldsDataRequestError } from './worlds-data-errors.ts';

type Attachment = NonNullable<GenerateWorkspaceWorldDraftPayload['attachment']>;

const draftErrorStatus = { forbidden: 403, invalid: 400, unavailable: 503 };

export function toDraftGeometry(objects: readonly WorldObject[]) {
  return objects.map(({ id, x, z, width, depth, elevation, heading }) => ({
    id,
    x,
    z,
    width,
    depth,
    elevation,
    heading,
  }));
}

export function toGenerationState(
  result: WorkspaceWorldGenerationResult
): StudioGenerationState {
  switch (result.status) {
    case 'ok':
      return { status: 'preview', draft: result.draft };
    case 'credits-unavailable':
      return { status: 'insufficient-credits' };
    case 'invalid':
      return { status: 'failed', reason: 'invalid' };
    case 'invalid-output':
      return { status: 'failed', reason: 'invalid-output' };
    default:
      return { status: 'failed', reason: 'unavailable' };
  }
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export async function toGenerationAttachment({
  file,
  kind,
}: StudioAttachment): Promise<Attachment> {
  const mediaType =
    kind === 'image'
      ? 'image/png'
      : file.type === 'text/markdown' || /\.md$/i.test(file.name)
        ? 'text/markdown'
        : 'text/plain';
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { mediaType, data: toBase64(bytes) };
}

/**
 * A generation scope id per workspace for this page session; each request
 * still carries its own idempotency id.
 */
const generationScopes = new Map<string, string>();

function generationScope(wsId: string) {
  let scope = generationScopes.get(wsId);
  if (!scope) {
    scope = crypto.randomUUID();
    generationScopes.set(wsId, scope);
  }
  return scope;
}

/** Studio drafts and generation through `@tuturuuu/internal-api/worlds`. */
export const studioWorldsData = {
  async getStudioWorkspace(wsId) {
    const result = await getWorkspaceWorldDraft(wsId);
    if (result.status === 'ok' || result.status === 'stale') {
      // Reading and saving share one workspace-settings permission check.
      return { draft: result.draft, canEdit: true };
    }
    throw new WorldsDataRequestError(draftErrorStatus[result.status]);
  },
  saveStudioDraft({ wsId, revision, objects }) {
    return saveWorkspaceWorldDraft(wsId, {
      revision,
      geometry: toDraftGeometry(objects),
    });
  },
  async generateStudioDraft(wsId, { instruction, attachment }) {
    const result = await generateWorkspaceWorldDraft(wsId, {
      requestId: crypto.randomUUID(),
      worldId: generationScope(wsId),
      instruction,
      ...(attachment && {
        attachment: await toGenerationAttachment(attachment),
      }),
    });
    return toGenerationState(result);
  },
} satisfies Pick<
  WorldsDataSource,
  'getStudioWorkspace' | 'saveStudioDraft' | 'generateStudioDraft'
>;

import { z } from 'zod';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  type InternalApiFetchInit,
  InternalApiError,
} from './client';
import { parseInternalApiError } from './internal-api-error';

// The wire schema is shared by saved and generated Worlds responses.
const pointSchema = z.object({ x: z.number(), z: z.number() });
const headingSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);
const boundsSchema = z.object({ width: z.number(), depth: z.number() });
const geometrySchema = pointSchema.extend({
  ...boundsSchema.shape,
  id: z.string(),
  elevation: z.number(),
  heading: headingSchema,
});
const worldSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  bounds: boundsSchema,
  spawns: z.array(pointSchema.extend({ heading: headingSchema })),
  objects: z.array(
    geometrySchema.extend({
      kind: z.enum(['booth', 'platform', 'fixture']),
      assetId: z.string().optional(),
    })
  ),
  assets: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['model', 'image']),
      digest: z.string(),
    })
  ),
});
const workspaceWorldDraftSchema = z.object({
  revision: z.number(),
  world: worldSchema,
});
const attachDraft = <Status extends 'ok' | 'stale'>(status: Status) =>
  z.object({ status: z.literal(status), draft: workspaceWorldDraftSchema });
const draftResultSchema = z.union([
  attachDraft('ok'),
  attachDraft('stale'),
  z.object({ status: z.enum(['forbidden', 'invalid', 'unavailable']) }),
]);
const generationResultSchema = z.union([
  z.object({ status: z.literal('ok'), draft: worldSchema }),
  z.object({
    status: z.enum([
      'forbidden',
      'invalid',
      'invalid-output',
      'credits-unavailable',
      'unavailable',
      'duplicate',
      'rate-limited',
    ]),
  }),
]);

const statusCodes = {
  ok: 200,
  stale: 409,
  forbidden: 403,
  invalid: 400,
  unavailable: 503,
  'invalid-output': 422,
  'credits-unavailable': 402,
  duplicate: 409,
  'rate-limited': 429,
} as const;

export type WorkspaceWorldDraftResult = z.infer<typeof draftResultSchema>;
export type WorkspaceWorldGenerationResult = z.infer<
  typeof generationResultSchema
>;
export type SaveWorkspaceWorldDraftPayload = {
  revision: number;
  geometry: z.infer<typeof geometrySchema>[];
};
export type GenerateWorkspaceWorldDraftPayload = {
  requestId: string;
  worldId: string;
  instruction: string;
  attachment?: {
    mediaType:
      | 'image/png'
      | 'text/plain'
      | 'text/markdown'
      | 'text/csv'
      | 'application/json';
    data: string;
  };
};

async function requestWorlds<T extends { status: keyof typeof statusCodes }>(
  wsId: string,
  endpoint: 'draft' | 'generation',
  schema: z.ZodType<T>,
  options: InternalApiClientOptions | undefined,
  init: InternalApiFetchInit
): Promise<T> {
  if (!wsId || wsId === '.' || wsId === '..') {
    throw new InternalApiError('Invalid workspace id', 400);
  }
  const response = await getInternalApiClient(options).fetch(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/worlds/${endpoint}`,
    { ...init, cache: 'no-store' }
  );
  const body: unknown = await (response.ok ? response : response.clone())
    .json()
    .catch(() => null);
  const parsed = schema.safeParse(body);
  if (parsed.success && statusCodes[parsed.data.status] === response.status) {
    if (!response.ok) await response.body?.cancel();
    return parsed.data;
  }

  if (!response.ok) throw await parseInternalApiError(response);
  throw new InternalApiError('Invalid Worlds API response', response.status);
}

export function getWorkspaceWorldDraft(
  wsId: string,
  options?: InternalApiClientOptions
) {
  return requestWorlds(wsId, 'draft', draftResultSchema, options, {
    method: 'GET',
  });
}

export function saveWorkspaceWorldDraft(
  wsId: string,
  payload: SaveWorkspaceWorldDraftPayload,
  options?: InternalApiClientOptions
) {
  return requestWorlds(wsId, 'draft', draftResultSchema, options, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function generateWorkspaceWorldDraft(
  wsId: string,
  payload: GenerateWorkspaceWorldDraftPayload,
  options?: InternalApiClientOptions
) {
  return requestWorlds(wsId, 'generation', generationResultSchema, options, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { z } from 'zod';
import { authorize, reply } from './access';
import {
  listPage,
  auditPage,
  mutationResult,
  validEventCursor,
} from './metadata';

const idSchema = z.uuid();
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const epoch = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const guard = z.strictObject({
  expectedEpoch: epoch,
  expectedRevision: revision,
});
const label = z.string().trim().min(1).max(120);
const credential = z.union([
  z.strictObject({ apiKey: z.string().min(1).max(4096) }),
  z.strictObject({
    location: z.string(),
    projectId: z.string(),
    serviceAccount: z.record(z.string(), z.unknown()),
  }),
]);
const schemas = {
  create: z.strictObject({
    expectedEpoch: epoch,
    provider: z.enum([
      'google_ai_studio',
      'google_vertex',
      'openai',
      'anthropic',
    ]),
    displayName: label,
    credential,
  }),
  rename: guard.extend({ displayName: label }),
  rotate: guard.extend({ expectedSecretRevision: revision, credential }),
  set_default: guard,
  enable: guard,
  disable: guard,
  verify: guard,
};

type Operation = keyof typeof schemas;
interface ProviderAdmin {
  list(cursor: string | null): Promise<unknown>;
  events(id: string, cursor: string | null): Promise<unknown>;
  mutate(input: {
    operation: Operation;
    actorId: string;
    operationId: string;
    id: string;
    payload: z.infer<(typeof schemas)[Operation]>;
  }): Promise<
    | { ok: true; data: unknown }
    | { ok: false; status: 400 | 404 | 409 | 422 | 503 }
  >;
}
export async function handle(
  request: Request,
  operation: Operation | 'list' | 'events',
  id?: string
) {
  try {
    const write = operation !== 'list' && operation !== 'events';
    const actor = await authorize(request, write);
    if (typeof actor !== 'string') return actor;
    if (id !== undefined && !idSchema.safeParse(id).success)
      return reply({ error: 'invalid' }, 400);
    const { env } = getCloudflareContext();
    const binding = (env as { PLATFORM_PROVIDER_ADMIN?: ProviderAdmin })
      .PLATFORM_PROVIDER_ADMIN;
    if (!binding) return reply({ error: 'unavailable' }, 503);
    const cursor = new URL(request.url).searchParams.get('cursor');
    if (operation === 'list') {
      if (cursor !== null && !idSchema.safeParse(cursor).success)
        return reply({ error: 'invalid' }, 400);
      return reply(listPage.parse(await binding.list(cursor)));
    }
    if (operation === 'events') {
      if (!id || (cursor !== null && !validEventCursor(cursor)))
        return reply({ error: 'invalid' }, 400);
      return reply(auditPage.parse(await binding.events(id, cursor)));
    }
    const key = idSchema.safeParse(request.headers.get('idempotency-key'));
    if (!key.success) return reply({ error: 'invalid' }, 400);
    if (
      request.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() !== 'application/json'
    )
      return reply({ error: 'invalid' }, 415);
    let payload;
    try {
      const bytes = await readBoundedResponseBytes({
        response: request,
        maxBytes: 32768,
        signal: request.signal,
      });
      try {
        payload = schemas[operation].parse(
          JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
        );
      } finally {
        bytes.fill(0);
      }
    } catch {
      return reply({ error: 'invalid' }, 400);
    }
    const result = await binding.mutate({
      operation,
      actorId: actor,
      operationId: key.data,
      id: id ?? key.data,
      payload,
    });
    if (result.ok) return reply({ data: mutationResult.parse(result.data) });
    const errors = {
      400: 'invalid',
      404: 'not_found',
      409: 'conflict',
      422: 'rejected',
      503: 'unavailable',
    } as const;
    return reply({ error: errors[result.status] }, result.status);
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
}

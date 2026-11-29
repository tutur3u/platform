import { z } from 'zod';

export const DOCS_SNAPSHOT_BYTES = 512 * 1024;
export const DOCS_UPDATE_BYTES = 64 * 1024;
export const DOCS_AWARENESS_BYTES = 4096;
export const DOCS_MAX_ROOMS = 20;
export const DOCS_TICKET_SECONDS = 60;

export const docsScopeSchema = z
  .object({
    workspace: z.uuid(),
    document: z.uuid(),
    epoch: z.uuid(),
  })
  .strict();

export const docsTicketSchema = docsScopeSchema
  .extend({
    aud: z.literal('tuturuuu.docs'),
    actor: z.uuid(),
    role: z.literal('manage_documents'),
    exp: z.number().int().positive(),
  })
  .strict();

export const docsRoomSchema = docsScopeSchema
  .extend({
    expiresAt: z.number().int().positive(),
  })
  .strict();

export const docsServiceSchema = docsScopeSchema
  .extend({
    aud: z.literal('tuturuuu.docs.service'),
    recovery: z.literal(true).optional(),
    operation: z.enum(['initialize', 'publish', 'stop', 'snapshot', 'recover']),
    exp: z.number().int().positive(),
  })
  .strict();

export type DocsScope = z.infer<typeof docsScopeSchema>;
export type DocsTicket = z.infer<typeof docsTicketSchema>;
export type DocsRoomLease = z.infer<typeof docsRoomSchema>;
export type DocsServiceOperation = z.infer<
  typeof docsServiceSchema
>['operation'];

export function docsPilotDocuments(value: string | undefined) {
  const ids = (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length <= DOCS_MAX_ROOMS &&
    ids.every((id) => z.uuid().safeParse(id).success)
    ? new Set(ids)
    : new Set<string>();
}

export function docsRoomKey({ workspace, document, epoch }: DocsScope) {
  return `${workspace}/${document}/${epoch}`;
}

export async function readDocsBytes(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

import type { OfficeContent } from '@tuturuuu/internal-api/office';
import {
  wikiSpaceRoles,
  wikiSpaceVisibilities,
} from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import { OfficeHttpError } from './response';
import { MAX_OFFICE_CONTENT_BYTES } from './limits';

export const idInput = z.guid();
export const kindInput = z.enum(['folder', 'doc', 'slides', 'sheet']);
export const revisionInput = z.int().min(1).max(2_147_483_647);
export const revisionParam = z
  .string()
  .regex(/^[1-9][0-9]{0,9}$/)
  .transform(Number)
  .pipe(revisionInput);
const title = z.string().trim().min(1).max(200);
const visibility = z.enum(wikiSpaceVisibilities);
// JSON parsing supplies the JSON types, and serialization bounds their size.
const content = z.custom<OfficeContent>((value) => value !== undefined);

export const createInput = z
  .strictObject({
    kind: kindInput,
    title,
    parent_id: idInput.nullable().optional(),
    content: content.optional(),
    content_schema_version: revisionInput.default(1),
    visibility: visibility.default('workspace'),
  })
  .refine(
    ({ kind, content, content_schema_version }) =>
      kind !== 'folder' || (content == null && content_schema_version === 1)
  );

export const updateInput = z
  .strictObject({
    title: title.optional(),
    parent_id: idInput.nullable().optional(),
    visibility: visibility.optional(),
    share_link: z.boolean().optional(),
  })
  .refine((input) => Object.keys(input).length > 0);

export const listInput = z.object({
  kind: kindInput.optional(),
  parent: z.union([idInput, z.literal('root')]).optional(),
  q: z.string().trim().max(200).optional(),
  cursor: idInput.optional(),
});

export const saveInput = z.strictObject({
  content,
  content_schema_version: revisionInput,
  base_revision: revisionInput,
  message: z.string().max(500).optional(),
  checkpoint: z.boolean().optional(),
});

export const restoreInput = z.strictObject({
  revision: revisionInput,
  base_revision: revisionInput,
});

export const memberIdentity = z.strictObject({ user_id: idInput });
export const memberInput = memberIdentity.extend({
  role: z.enum(wikiSpaceRoles),
});

export function officeInput<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown
): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) throw new OfficeHttpError('invalid_request');
  return result.data;
}

export async function officeBody<Schema extends z.ZodType>(
  schema: Schema,
  req: Request,
  maxBytes = 16 * 1024
) {
  if (Number(req.headers.get('content-length')) > maxBytes) {
    throw new OfficeHttpError('payload_too_large');
  }
  const reader = req.body?.getReader();
  if (!reader) throw new OfficeHttpError('invalid_request');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let length = 0;
  let body: unknown;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new OfficeHttpError('payload_too_large');
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    body = JSON.parse(chunks.join(''), (_key, value: unknown) => {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new OfficeHttpError('invalid_request');
      }
      if (typeof value === 'string' && value.includes('\0')) {
        throw new OfficeHttpError('invalid_request');
      }
      return value;
    });
  } catch (error) {
    if (error instanceof OfficeHttpError) throw error;
    throw new OfficeHttpError('invalid_request');
  } finally {
    reader.releaseLock();
  }
  return officeInput(schema, body);
}

export function checkOfficeContentSize(content: OfficeContent) {
  let text: string;
  try {
    text = JSON.stringify(content);
  } catch {
    throw new OfficeHttpError('invalid_request');
  }
  if (new TextEncoder().encode(text).byteLength > MAX_OFFICE_CONTENT_BYTES) {
    throw new OfficeHttpError('payload_too_large');
  }
}

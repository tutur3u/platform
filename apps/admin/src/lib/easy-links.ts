import 'server-only';

import { createClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import { partners } from './easy';

const partner = z.enum(partners);
const action = z.enum(['bind', 'enable', 'disable']);
const id = z.guid();

export const changeSchema = z.strictObject({
  partner,
  action,
  ws_id: id,
  version: id,
});

const link = z.object({
  partner,
  ws_id: id.nullable(),
  allowed_ws_name: z.string().trim().nullable(),
  allowed_ws_id: id.nullable(),
  enabled: z.boolean(),
  push_enabled: z.boolean(),
  version: id,
  has_dependents: z.boolean(),
});

const snapshot = z.object({
  links: z
    .array(link)
    .length(2)
    .refine(([first, second]) => first?.partner !== second?.partner),
  audit: z
    .array(
      changeSchema.extend({
        actor: id,
        occurred_at: z.iso.datetime({ offset: true }),
        old_ws_id: id.nullable(),
        enabled: z.boolean(),
      })
    )
    .max(20),
});

export type EasyLink = z.infer<typeof link>;
export type EasyChange = z.infer<typeof changeSchema>;
export type EasySnapshot = z.infer<typeof snapshot>;

export async function portalSession(actor: string) {
  // The proxy may supply an app-session bearer. Only the central cookie
  // client can verify the matching Auth user and run the RPC as that user.
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user || data.user.is_anonymous || data.user.id !== actor) {
    return null;
  }
  return client;
}

export async function readLinks(
  actor: string
): Promise<EasySnapshot | 'reauth' | 'error'> {
  try {
    const client = await portalSession(actor);
    if (!client) return 'reauth';
    const { data, error } = await client.rpc('admin_parent_portal_links');
    if (error) return error.code === '42501' ? 'reauth' : 'error';
    return snapshot.parse(data);
  } catch {
    return 'error';
  }
}

export function confirmsChange(
  data: unknown,
  change: EasyChange,
  actor: string
) {
  const result = snapshot.safeParse(data);
  if (!result.success) return false;
  const row = result.data.links.find((item) => item.partner === change.partner);
  if (
    !row ||
    row.ws_id !== change.ws_id ||
    row.version === change.version ||
    row.enabled !== (change.action === 'enable') ||
    row.push_enabled
  ) {
    return false;
  }
  return result.data.audit.some(
    (event) =>
      event.version === row.version &&
      event.actor === actor &&
      event.partner === row.partner &&
      event.action === change.action &&
      event.ws_id === row.ws_id &&
      event.enabled === row.enabled
  );
}

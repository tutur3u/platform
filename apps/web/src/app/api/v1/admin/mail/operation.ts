import {
  mailAdminGrant,
  mailAdminInspection,
  type MailAdminRequest,
} from '@tuturuuu/internal-api/mail-admin';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { SupabaseClient } from '@tuturuuu/supabase/types';
import type { Database, Json } from '@tuturuuu/types';

const statuses = {
  forbidden: 403,
  invalid_input: 400,
  domain_unavailable: 409,
  employee_mailbox: 409,
  mailbox_not_found: 404,
  mailbox_ineligible: 409,
  member_not_found: 404,
  member_ambiguous: 409,
  member_ineligible: 409,
  owner_address_mismatch: 409,
  owner_conflict: 409,
} as const;

type MailAdminDatabase = Omit<Database, 'private'> & {
  private: Omit<Database['private'], 'Functions'> & {
    Functions: Database['private']['Functions'] & {
      mail_admin_operation: {
        Args: {
          p_actor: string;
          p_operation: MailAdminRequest['operation'];
          p_address: string;
          p_member?: string;
          p_apply?: boolean;
          p_ensure_owner?: boolean;
        };
        Returns: Json;
      };
    };
  };
};

export async function executeMailAdminOperation(
  actorId: string,
  input: MailAdminRequest
) {
  const db = (await createAdminClient({
    noCookie: true,
  })) as SupabaseClient<MailAdminDatabase>;
  const { data, error } = await db
    .schema('private')
    .rpc('mail_admin_operation', {
      p_actor: actorId,
      p_operation: input.operation,
      p_address: input.address,
      ...(input.operation === 'grant'
        ? {
            p_member: input.member,
            p_apply: input.apply,
            p_ensure_owner: input.ensureOwner,
          }
        : {}),
    })
    .abortSignal(AbortSignal.timeout(5000));
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883')
      return { body: { error: 'operation_unavailable' }, status: 503 };
    throw new Error('Mail administration unavailable');
  }

  if (
    typeof data === 'object' &&
    data !== null &&
    'error' in data &&
    typeof data.error === 'string' &&
    Object.hasOwn(statuses, data.error)
  ) {
    const code = data.error as keyof typeof statuses;
    return { body: { error: code }, status: statuses[code] };
  }

  const body =
    input.operation === 'inspect'
      ? mailAdminInspection.parse(data)
      : mailAdminGrant.parse(data);
  return { body, status: 200 };
}

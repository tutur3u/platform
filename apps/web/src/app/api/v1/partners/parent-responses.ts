import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
import type { Partner } from './parent-partner';

export type PortalParams = {
  childId?: string;
  reportId?: string;
  invoiceId?: string;
  noticeId?: string;
  dailyId?: string;
  fileId?: string;
};

/** The verified parent and the center `parentRoute` chose for the account. */
export type Parent = { id: string; partner: Partner };

/** Runs only for a verified parent. */
export type ParentHandler = (
  request: NextRequest,
  parent: Parent,
  params: PortalParams
) => Promise<NextResponse>;

/** Calls a function the generated database types do not list. */
export async function callPrivate(
  fn: string,
  args: Record<string, unknown>
): Promise<{ data: unknown; error: unknown }> {
  const db = await createAdminClient({ noCookie: true });
  const scoped = db.schema('private') as unknown as {
    rpc: (
      name: string,
      args: Record<string, unknown>
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  return scoped.rpc(fn, args);
}

export const notFound = () =>
  NextResponse.json({ error: 'not_found' }, { status: 404 });

export function unavailable() {
  return NextResponse.json({ error: 'unavailable' }, { status: 503 });
}

import { type NextRequest, NextResponse } from 'next/server';
import type { Partner } from './parent-partner';

export type PortalParams = {
  childId?: string;
  reportId?: string;
  invoiceId?: string;
  noticeId?: string;
};

/** The verified parent and the center `parentRoute` chose for the account. */
export type Parent = { id: string; partner: Partner };

/** Runs only for a verified parent. */
export type ParentHandler = (
  request: NextRequest,
  parent: Parent,
  params: PortalParams
) => Promise<NextResponse>;

export function unavailable() {
  return NextResponse.json({ error: 'unavailable' }, { status: 503 });
}

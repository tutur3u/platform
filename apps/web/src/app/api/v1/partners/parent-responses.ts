import { type NextRequest, NextResponse } from 'next/server';

export type Partner = 'easy';

export type PortalParams = {
  childId?: string;
  reportId?: string;
  invoiceId?: string;
};

/** Runs only for a verified parent; `parentRoute` supplies the parent's ID. */
export type ParentHandler = (
  request: NextRequest,
  parentId: string,
  params: PortalParams
) => Promise<NextResponse>;

export function unavailable() {
  return NextResponse.json({ error: 'unavailable' }, { status: 503 });
}

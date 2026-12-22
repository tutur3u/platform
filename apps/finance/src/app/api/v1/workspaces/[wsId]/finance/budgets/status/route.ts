import { NextResponse } from 'next/server';
import { loadBudgetStatus, requireBudgetAccess } from '../shared';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

export async function GET(request: Request, { params }: Params) {
  const access = await requireBudgetAccess(request, (await params).wsId);
  if ('error' in access) {
    return access.error;
  }

  const { sbAdmin, wsId } = access;
  const status = await loadBudgetStatus(sbAdmin, wsId);

  if (!status) {
    return NextResponse.json(
      { message: 'Error fetching budget status' },
      { status: 500 }
    );
  }

  return NextResponse.json(status.rows);
}

import { validateFinanceReferences } from '@tuturuuu/apis/finance/workspace-references';
import { NextResponse } from 'next/server';
import {
  budgetPayloadSchema,
  requireBudgetAccess,
  toBudgetMutationPayload,
  withCurrentSpending,
} from './shared';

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
  const { data, error } = await sbAdmin
    .from('finance_budgets')
    .select('*')
    .eq('ws_id', wsId)
    .eq('is_active', true)
    .order('created_at', { ascending: false });

  const budgets = error
    ? null
    : await withCurrentSpending(sbAdmin, wsId, data ?? []);

  if (!budgets) {
    if (error) console.error('Error fetching budgets:', error);
    return NextResponse.json(
      { message: 'Error fetching budgets' },
      { status: 500 }
    );
  }

  return NextResponse.json(budgets);
}

export async function POST(request: Request, { params }: Params) {
  const access = await requireBudgetAccess(request, (await params).wsId);
  if ('error' in access) {
    return access.error;
  }

  const parsed = budgetPayloadSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request data', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { sbAdmin, wsId } = access;
  const invalidReference = await validateFinanceReferences(
    sbAdmin,
    wsId,
    parsed.data
  );
  if (invalidReference) return invalidReference;

  const insert = (currency?: string) =>
    sbAdmin
      .from('finance_budgets')
      .insert({ ...toBudgetMutationPayload(wsId, parsed.data), currency })
      .select('*')
      .single();
  let { data, error } = await insert(parsed.data.currency);
  // The database does not have the currency column yet.
  if (error?.code === 'PGRST204') ({ data, error } = await insert());

  if (error || !data) {
    console.error('Error creating budget:', error);
    return NextResponse.json(
      { message: 'Error creating budget' },
      { status: 500 }
    );
  }

  const saved = await withCurrentSpending(sbAdmin, wsId, [data]);
  return NextResponse.json(saved?.[0] ?? data);
}

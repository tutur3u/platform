import { NextResponse } from 'next/server';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../request-access';
import {
  callPrivateInstrumentRpc,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  mapInstrumentRpcError,
} from '../shared';

interface Params {
  params: Promise<{ wsId: string }>;
}

const ALLOWED_STATUSES = new Set(['holding', 'sold']);

export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  if (
    !hasAnyFinancePermission(permissions, [
      'manage_finance',
      'view_transactions',
    ])
  ) {
    return missingFinancePermissionResponse();
  }

  const url = new URL(req.url);
  const rawStatus = url.searchParams.get('status');
  const status =
    rawStatus && ALLOWED_STATUSES.has(rawStatus) ? rawStatus : null;

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'read_finance_instruments_portfolio', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_status: status,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(data);
}

import {
  DELETE as handleDELETE,
  POST as handlePOST,
} from '@tuturuuu/apis/finance/instruments/lots/[lotId]/dispose/route';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';

type Params = { params: Promise<{ wsId: string; lotId: string }> };

export async function POST(request: Request, context: Params) {
  return handlePOST(
    request,
    context,
    await resolveFinanceRouteAuthContext(request)
  );
}

export async function DELETE(request: Request, context: Params) {
  return handleDELETE(
    request,
    context,
    await resolveFinanceRouteAuthContext(request)
  );
}

import {
  PATCH as handlePATCH,
  POST as handlePOST,
} from '@tuturuuu/apis/finance/instruments/rate-tables/[tableId]/route';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';

type Params = { params: Promise<{ wsId: string; tableId: string }> };

export async function PATCH(request: Request, context: Params) {
  return handlePATCH(
    request,
    context,
    await resolveFinanceRouteAuthContext(request)
  );
}

export async function POST(request: Request, context: Params) {
  return handlePOST(
    request,
    context,
    await resolveFinanceRouteAuthContext(request)
  );
}

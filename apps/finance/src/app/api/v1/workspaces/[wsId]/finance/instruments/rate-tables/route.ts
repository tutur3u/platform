import {
  GET as handleGET,
  POST as handlePOST,
} from '@tuturuuu/apis/finance/instruments/rate-tables/route';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';

type Params = { params: Promise<{ wsId: string }> };

export async function GET(request: Request, context: Params) {
  return handleGET(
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

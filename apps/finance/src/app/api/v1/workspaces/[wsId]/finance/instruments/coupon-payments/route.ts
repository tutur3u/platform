import { POST as handlePOST } from '@tuturuuu/apis/finance/instruments/coupon-payments/route';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';

type Params = { params: Promise<{ wsId: string }> };

export async function POST(request: Request, context: Params) {
  return handlePOST(
    request,
    context,
    await resolveFinanceRouteAuthContext(request)
  );
}

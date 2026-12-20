import { GET as handleGET } from '@tuturuuu/apis/finance/instruments/portfolio/route';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';

type Params = { params: Promise<{ wsId: string }> };

export async function GET(request: Request, context: Params) {
  return handleGET(
    request,
    context,
    await resolveFinanceRouteAuthContext(request)
  );
}

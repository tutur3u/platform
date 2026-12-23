import {
  DELETE as handleDELETE,
  GET as handleGET,
  PATCH as handlePATCH,
  POST as handlePOST,
} from '@tuturuuu/apis/finance/instruments/lots/[lotId]/coupons/route';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';

type Params = { params: Promise<{ wsId: string; lotId: string }> };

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

export async function PATCH(request: Request, context: Params) {
  return handlePATCH(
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

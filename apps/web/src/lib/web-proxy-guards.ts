import { MEET_QA_OPERATOR_VERIFY_PATH } from '@tuturuuu/utils/meet-qa-operator-contract';
import { type NextRequest, NextResponse } from 'next/server';
import { withholdPagePostRenewal } from './auth/page-post-session';
import { sendNavigationToSecondStep } from './auth/second-step-navigation';
import { guardOfficePage } from './office/office-page-gate';
import { withStagingOriginProof } from './staging-origin-proof';
import { configureWebIdentityAbuseGuard } from './web-identity-abuse-guard';

export function withWebProxyGuards(
  proxy: (request: NextRequest) => Promise<NextResponse>
) {
  return withStagingOriginProof(
    async (request: NextRequest) => {
      // The Meet service route admits its own callers before reading a body.
      if (request.nextUrl.pathname === MEET_QA_OPERATOR_VERIFY_PATH)
        return NextResponse.next();

      configureWebIdentityAbuseGuard();
      return guardOfficePage(
        request,
        withholdPagePostRenewal(
          request,
          sendNavigationToSecondStep(request, await proxy(request))
        )
      );
    },
    () =>
      new NextResponse('Forbidden', {
        status: 403,
        headers: { 'Cache-Control': 'no-store' },
      })
  );
}

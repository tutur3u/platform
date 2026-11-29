import { type NextRequest, NextResponse } from 'next/server';
import { guardOfficePage } from './office/office-page-gate';
import { withStagingOriginProof } from './staging-origin-proof';
import { configureWebIdentityAbuseGuard } from './web-identity-abuse-guard';

export function withWebProxyGuards(
  proxy: (request: NextRequest) => Promise<NextResponse>
) {
  return withStagingOriginProof(
    async (request: NextRequest) => {
      configureWebIdentityAbuseGuard();
      return guardOfficePage(request, await proxy(request));
    },
    () =>
      new NextResponse('Forbidden', {
        status: 403,
        headers: { 'Cache-Control': 'no-store' },
      })
  );
}

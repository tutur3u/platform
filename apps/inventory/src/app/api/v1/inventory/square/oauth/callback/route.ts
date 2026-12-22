import { authorizeInventoryWorkspace } from '@tuturuuu/inventory-core/commerce/auth';
import {
  completeInventorySquareOAuthCallback,
  getInventorySquareOAuthWorkspaceId,
} from '@tuturuuu/inventory-core/commerce/square';
import { canManageInventorySetup } from '@tuturuuu/inventory-core/permissions';
import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const squareError = url.searchParams.get('error');

  if (squareError) {
    const redirect = new URL('/?square=oauth_error', url.origin);
    return NextResponse.redirect(redirect);
  }

  if (!code || !state) {
    return NextResponse.json(
      { message: 'Missing Square OAuth callback parameters' },
      { status: 400 }
    );
  }

  try {
    // The signed-in person must be the one who started this connection and
    // must still be allowed to manage inventory setup.
    const wsId = await getInventorySquareOAuthWorkspaceId(state);
    const authorization = wsId
      ? await authorizeInventoryWorkspace(request, wsId)
      : null;
    if (
      !authorization?.ok ||
      !canManageInventorySetup(authorization.value.permissions)
    ) {
      return NextResponse.redirect(new URL('/?square=oauth_error', url.origin));
    }

    const result = await completeInventorySquareOAuthCallback({
      code,
      origin: url.origin,
      state,
      userId: authorization.value.userId,
      wsId: authorization.value.wsId,
    });
    const redirect = new URL(result.returnTo || '/', url.origin);
    redirect.searchParams.set('square', 'connected');
    return NextResponse.redirect(redirect);
  } catch (error) {
    console.error('Failed to complete Square OAuth callback', error);
    const redirect = new URL('/?square=oauth_error', url.origin);
    return NextResponse.redirect(redirect);
  }
}

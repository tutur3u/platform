import { propagateAuthCookies } from '@tuturuuu/auth/proxy';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
  WorkspaceNotFoundError,
} from '@tuturuuu/utils/workspace-helper';
import type { NextRequest, NextResponse } from 'next/server';
import { LOCALE_COOKIE_NAME } from '@/constants/common';

const route =
  /^\/(?:(en|vi)\/)?([^/]+)\/office\/(sheets|slides)(?:\/[^/]+(?:\/present)?)?\/?$/u;

/** Resolve page availability before the App Router streams its dashboard shell. */
export async function guardOfficePage(
  request: NextRequest,
  response: NextResponse
): Promise<NextResponse> {
  if (
    response.status !== 200 ||
    (request.method !== 'GET' && request.method !== 'HEAD')
  ) {
    return response;
  }

  const match = route.exec(request.nextUrl.pathname);
  if (!match) return response;
  const [, locale, slug, editor] = match;
  if (!slug || slug === 'api') return response;

  const supabase = await createClient(request);
  const { user } = await resolveAuthenticatedSessionUser(supabase);
  if (!user) return response;

  const wsId = await normalizeWorkspaceId(slug, supabase).catch(
    (error: unknown) => {
      if (error instanceof WorkspaceNotFoundError) return null;
      throw error;
    }
  );
  if (wsId) {
    const membership = await verifyWorkspaceMembershipType({
      requiredType: 'ANY',
      supabase,
      userId: user.id,
      wsId,
    });
    const flag = editor === 'sheets' ? 'ENABLE_SHEETS' : 'ENABLE_SLIDES';
    if (membership.ok && (await getFeatureFlag(wsId, flag))) return response;
  }

  const { officePageNotFound } = await import('./office-page-not-found');
  const denied = await officePageNotFound(
    request,
    locale ?? request.cookies.get(LOCALE_COOKIE_NAME)?.value
  );
  propagateAuthCookies(response, denied);
  return denied;
}

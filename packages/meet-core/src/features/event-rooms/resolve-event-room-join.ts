import {
  InternalApiError,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api/client';
import {
  type MeetEventRoomJoinResolution,
  meetEventRoomSlugSchema,
  resolveMeetEventRoomJoin,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';

type HeaderAccessor = Pick<Headers, 'get'>;

export interface EventRoomJoinDependencies {
  resolve: (
    slug: string,
    requestHeaders: HeaderAccessor
  ) => Promise<MeetEventRoomJoinResolution>;
}

const defaultDependencies: EventRoomJoinDependencies = {
  resolve: (slug, requestHeaders) =>
    resolveMeetEventRoomJoin(
      slug,
      withForwardedInternalApiAuth(requestHeaders)
    ),
};

/**
 * Resolves an event room slug for the current viewer. Malformed slugs and a
 * missing room both settle as `not_found`; other failures propagate to the
 * route error boundary.
 */
export async function resolveEventRoomJoin(
  slug: string,
  requestHeaders: HeaderAccessor,
  dependencies: EventRoomJoinDependencies = defaultDependencies
): Promise<MeetEventRoomJoinResolution> {
  const parsed = meetEventRoomSlugSchema.safeParse(slug);
  if (!parsed.success || parsed.data !== slug) return { status: 'not_found' };
  try {
    return await dependencies.resolve(parsed.data, requestHeaders);
  } catch (error) {
    if (error instanceof InternalApiError && error.status === 404)
      return { status: 'not_found' };
    throw error;
  }
}

/** Locale-aware path inside the Meet app (`en` has no prefix). */
export function meetLocalePath(locale: string, path: string) {
  return `${locale === 'en' ? '' : `/${locale}`}${path}`;
}

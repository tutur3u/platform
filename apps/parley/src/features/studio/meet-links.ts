import { isAppMounted } from '@tuturuuu/utils/app-mounts';
import { meetPublicUrl } from '@tuturuuu/utils/meet-url';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import { getLocalInternalAppUrl } from '@tuturuuu/utils/internal-domains';

/** Always targets Meet, even when the shared runtime's BASE_URL targets Parley. */
export function meetReviewUrl(wsId: string, meetingId: string) {
  return meetAppUrl(
    `/${encodeURIComponent(wsId)}/meetings/${encodeURIComponent(meetingId)}`
  );
}

/** A Meet page URL for a path that starts with `/`. */
export function meetAppUrl(path: string) {
  if (isAppMounted('meet')) return meetPublicUrl(path);
  const origin = resolveInternalAppUrl({
    appName: 'meet',
    candidates: [
      process.env.MEET_APP_URL,
      process.env.NEXT_PUBLIC_MEET_APP_URL,
    ],
    fallback:
      process.env.NODE_ENV === 'production'
        ? 'https://meet.tuturuuu.com'
        : getLocalInternalAppUrl('meet', 'http://localhost:7807'),
  });
  return `${origin}${path}`;
}

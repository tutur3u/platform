import type { CurrentUserProfileResponse } from '@tuturuuu/internal-api';

type Profile = Pick<
  CurrentUserProfileResponse,
  'display_name' | 'full_name' | 'handle'
>;

/**
 * The name other people see on this user's caret and avatar. Account ids are
 * never shown; without a profile name the localized fallback is used.
 */
export function collaboratorName(
  profile: Profile | null | undefined,
  fallback: string
) {
  for (const value of [
    profile?.display_name,
    profile?.full_name,
    profile?.handle,
  ]) {
    const name = value?.trim();
    if (name) return name;
  }
  return fallback;
}

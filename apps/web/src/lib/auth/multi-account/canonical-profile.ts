import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { WebAccountSummary } from './types';

interface CanonicalProfile {
  avatar_url: string | null;
  display_name: string | null;
}

export async function readCanonicalProfiles(userIds: string[]) {
  const uniqueIds = [...new Set(userIds)];
  const profiles = new Map<string, CanonicalProfile>();

  if (uniqueIds.length === 0) {
    return profiles;
  }

  try {
    const admin = await createAdminClient({ noCookie: true });
    const { data, error } = await admin
      .from('users')
      .select('id, display_name, avatar_url')
      .in('id', uniqueIds);

    if (error || !data) {
      return profiles;
    }

    for (const row of data) {
      profiles.set(row.id, {
        avatar_url: row.avatar_url,
        display_name: row.display_name,
      });
    }
  } catch {
    return profiles;
  }

  return profiles;
}

export function profileFields(
  profile: CanonicalProfile | undefined,
  fallback: { avatarUrl: string | null; displayName: string | null }
) {
  if (!profile) {
    return {
      avatar_url: fallback.avatarUrl,
      display_name: fallback.displayName,
    };
  }

  const displayName = profile.display_name?.trim();

  return {
    avatar_url: profile.avatar_url,
    display_name: displayName ? displayName : fallback.displayName,
  };
}

export function applyCanonicalProfile(
  summary: WebAccountSummary,
  profile: CanonicalProfile | undefined
): WebAccountSummary {
  const fields = profileFields(profile, {
    avatarUrl: summary.metadata.avatarUrl,
    displayName: summary.metadata.displayName,
  });

  return {
    ...summary,
    metadata: {
      ...summary.metadata,
      avatarUrl: fields.avatar_url,
      displayName: fields.display_name,
    },
  };
}

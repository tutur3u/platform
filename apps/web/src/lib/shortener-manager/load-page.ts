import { shortLinkPage } from '@tuturuuu/internal-api/shortener-links';
import type { ShortenerLinkPage } from '@tuturuuu/internal-api/shortener-manager';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { callShortenerManager } from './rpc';

export type ShortenerManagerPageLoad =
  | { kind: 'refused' }
  | { kind: 'ready'; page: ShortenerLinkPage };

/**
 * Loads the first page of platform short links for the signed-in actor.
 * Access is the database manager decision: a missing session or a refusal
 * (`42501`) yields `refused`, so the page renders not-found rather than
 * revealing the manager to people outside staff role management.
 */
export async function loadShortenerManagerPage(): Promise<ShortenerManagerPageLoad> {
  const { user, authError } = await resolveAuthenticatedSessionUser(
    await createClient()
  );
  if (authError || !user?.id) return { kind: 'refused' };

  const { data, error } = await callShortenerManager(user.id, 'list', {});
  if (error) {
    if (error.code === '42501') return { kind: 'refused' };
    throw new Error('Shortener manager list failed');
  }

  const page = shortLinkPage.safeParse(data);
  if (!page.success) throw new Error('Shortener manager list was malformed');
  return { kind: 'ready', page: page.data };
}

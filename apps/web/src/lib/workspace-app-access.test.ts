import type { PermissionId } from '@tuturuuu/types';
import { LAUNCHABLE_APPS } from '@tuturuuu/utils/launchable-apps';
import { describe, expect, it } from 'vitest';
import { getAvailableWorkspaceApps } from './workspace-app-access';

function available(
  grants: PermissionId[],
  policy: Partial<Parameters<typeof getAvailableWorkspaceApps>[0]> = {},
  tiers = { canUseAiTier: true, canUseChatTier: true }
) {
  return getAvailableWorkspaceApps(
    {
      aiOnly: false,
      canUseMail: false,
      hasPermission: (permission) => grants.includes(permission),
      isAiEnabled: false,
      isSheetsEnabled: false,
      isShortenerEnabled: false,
      isSlidesEnabled: false,
      isWikiEnabled: false,
      ...policy,
    },
    tiers
  );
}

describe('workspace app availability', () => {
  it('keeps all registry destinations available when all gates pass', () => {
    expect(
      available([], {
        canUseMail: true,
        hasPermission: () => true,
        isAiEnabled: true,
        isSheetsEnabled: true,
        isShortenerEnabled: true,
        isSlidesEnabled: true,
        isWikiEnabled: true,
      })
    ).toEqual(LAUNCHABLE_APPS.map(({ slug }) => slug));
  });

  it('has no implicit product grant for users without effective permissions', () => {
    expect(available([])).toEqual(
      expect.arrayContaining(['platform', 'meet', 'tools'])
    );
    for (const slug of [
      'ai',
      'calendar',
      'chat',
      'contacts',
      'documents',
      'drive',
      'forms',
      'inventory',
      'mail',
      'sheets',
      'shortener',
      'slides',
      'tasks',
      'wiki',
    ]) {
      expect(available([])).not.toContain(slug);
    }
  });

  it('honors alternative read grants and keeps flags and tiers independent', () => {
    const result = available(
      ['ai_lab', 'view_chat', 'view_form_analytics', 'view_users_public_info'],
      { isAiEnabled: true },
      { canUseAiTier: false, canUseChatTier: false }
    );
    expect(result).toEqual(expect.arrayContaining(['forms', 'contacts']));
    expect(result).not.toContain('ai');
    expect(result).not.toContain('chat');
  });

  it('keeps AI-only mode in force for actors who otherwise have access', () => {
    const result = available([], { aiOnly: true, hasPermission: () => true });
    for (const slug of [
      'calendar',
      'documents',
      'finance',
      'inventory',
      'tasks',
      'track',
    ]) {
      expect(result).not.toContain(slug);
    }
  });
});

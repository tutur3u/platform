import { describe, expect, it } from 'vitest';
import {
  resolveOfficeAccess,
  resolveWikiSpaceAccess,
  wikiSpaceVisibilities,
} from './access';

const outsider = {
  authenticated: true,
  workspaceMember: false,
  canManageDocuments: false,
  spaceRole: null,
};

describe('Office access', () => {
  it('shares its resolver with Wiki', () => {
    expect(resolveWikiSpaceAccess).toBe(resolveOfficeAccess);
  });

  it.each(wikiSpaceVisibilities)(
    'honors explicit roles for %s items',
    (visibility) => {
      for (const [spaceRole, canEdit, canManage] of [
        ['viewer', false, false],
        ['editor', true, false],
        ['admin', true, true],
      ] as const) {
        expect(
          resolveOfficeAccess(visibility, { ...outsider, spaceRole })
        ).toEqual({
          canRead: true,
          canEdit,
          canManage,
        });
      }
    }
  );

  it('requires workspace membership for workspace management permissions', () => {
    const viewer = { ...outsider, canManageDocuments: true };
    expect(resolveOfficeAccess('restricted', viewer).canRead).toBe(false);
    expect(
      resolveOfficeAccess('restricted', { ...viewer, workspaceMember: true })
    ).toEqual({
      canRead: true,
      canEdit: true,
      canManage: true,
    });
  });

  it('limits anonymous tokens to public read access', () => {
    const viewer = { ...outsider, authenticated: false, viaShareToken: true };
    expect(resolveOfficeAccess('public', viewer)).toEqual({
      canRead: true,
      canEdit: false,
      canManage: false,
    });
    expect(resolveOfficeAccess('restricted', viewer).canRead).toBe(false);
  });
});

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vi_ from '../../messages/vi.json';
import {
  OFFICE_APP_FLAGS,
  officeAppLoginTarget,
  officeAppWorkspacePath,
  resolveOfficeAppEntry,
} from '@/lib/office-app-entry';

const personal = { id: 'personal-id', name: 'Ada', personal: true };
const team = { id: 'team-id', name: 'Product Team', personal: false };
const other = { id: 'other-id', name: 'Archive', personal: false };

function flags(enabled: string[]) {
  return vi.fn(async (wsId: string) => enabled.includes(wsId));
}

describe.each(['slides', 'sheets'] as const)('%s app entry', (app) => {
  it('returns signed-out visitors to the same app after login', () => {
    expect(officeAppLoginTarget(app, 'en')).toBe(`/login?nextUrl=%2F${app}`);
    expect(officeAppLoginTarget(app, 'vi')).toBe(
      `/login?nextUrl=%2Fvi%2F${app}`
    );
    expect(officeAppLoginTarget(app, '//other.test')).toBe(
      `/login?nextUrl=%2F${app}`
    );
  });

  it('uses the existing editor slug for each workspace', () => {
    expect(officeAppWorkspacePath(app, 'vi', personal)).toBe(
      `/vi/personal/office/${app}`
    );
    expect(officeAppWorkspacePath(app, 'en', { id: ROOT_WORKSPACE_ID })).toBe(
      `/internal/office/${app}`
    );
    expect(officeAppWorkspacePath(app, 'xx', team)).toBe(
      `/team-id/office/${app}`
    );
  });

  it('checks the same workspace flag as the Office pages', () => {
    expect(OFFICE_APP_FLAGS[app]).toBe(
      app === 'slides' ? 'ENABLE_SLIDES' : 'ENABLE_SHEETS'
    );
  });

  describe.each([
    ['en', ''],
    ['vi', '/vi'],
  ] as const)('%s', (locale, prefix) => {
    it('opens the default workspace when it has the app', async () => {
      const isEnabled = flags([personal.id, team.id]);
      await expect(
        resolveOfficeAppEntry({
          app,
          locale,
          defaultWorkspace: personal,
          workspaces: [personal, team],
          isEnabled,
        })
      ).resolves.toEqual({
        kind: 'open',
        href: `${prefix}/personal/office/${app}`,
      });
      expect(isEnabled).toHaveBeenCalledTimes(1);
    });

    it('offers another member team when the personal default is off', async () => {
      const isEnabled = flags([team.id]);
      await expect(
        resolveOfficeAppEntry({
          app,
          locale,
          defaultWorkspace: personal,
          workspaces: [other, personal, team],
          isEnabled,
        })
      ).resolves.toEqual({
        kind: 'select',
        workspaces: [
          {
            id: team.id,
            name: team.name,
            personal: false,
            href: `${prefix}/team-id/office/${app}`,
          },
        ],
      });
      expect(isEnabled.mock.calls.map(([id]) => id).sort()).toEqual(
        [other.id, personal.id, team.id].sort()
      );
    });

    it('lists only enabled workspaces, personal first, then by name', async () => {
      const zeta = { id: 'zeta-id', name: 'Zeta', personal: false };
      const result = await resolveOfficeAppEntry({
        app,
        locale,
        defaultWorkspace: other,
        workspaces: [zeta, team, personal, other],
        isEnabled: flags([zeta.id, team.id, personal.id]),
      });
      expect(
        result.kind === 'select' && result.workspaces.map((w) => w.href)
      ).toEqual([
        `${prefix}/personal/office/${app}`,
        `${prefix}/team-id/office/${app}`,
        `${prefix}/zeta-id/office/${app}`,
      ]);
    });

    it('reports unavailable when no workspace is eligible', async () => {
      for (const workspaces of [[personal, team], [], null]) {
        await expect(
          resolveOfficeAppEntry({
            app,
            locale,
            defaultWorkspace: personal,
            workspaces,
            isEnabled: flags([]),
          })
        ).resolves.toEqual({ kind: 'unavailable' });
      }
      await expect(
        resolveOfficeAppEntry({
          app,
          locale,
          defaultWorkspace: null,
          workspaces: null,
          isEnabled: flags([]),
        })
      ).resolves.toEqual({ kind: 'unavailable' });
    });

    it('treats a failed flag lookup as disabled', async () => {
      const isEnabled = vi.fn(async (wsId: string) => {
        if (wsId === personal.id) throw new Error('lookup failed');
        return false;
      });
      await expect(
        resolveOfficeAppEntry({
          app,
          locale,
          defaultWorkspace: personal,
          workspaces: [personal, team],
          isEnabled,
        })
      ).resolves.toEqual({ kind: 'unavailable' });
    });
  });
});

describe('office app entry messages', () => {
  const keys = (value: object): string[] =>
    Object.entries(value).flatMap(([key, child]) =>
      typeof child === 'object' && child
        ? keys(child).map((nested) => `${key}.${nested}`)
        : [key]
    );

  it('has the same localized keys in English and Vietnamese', () => {
    const english = en['office-app-entry'];
    const vietnamese = vi_['office-app-entry'];
    expect(keys(vietnamese).sort()).toEqual(keys(english).sort());
    for (const key of [
      'choose_title',
      'choose_description',
      'unavailable_title',
      'unavailable_description',
    ] as const) {
      expect(english[key]).toContain('{app}');
      expect(vietnamese[key]).toContain('{app}');
      expect(vietnamese[key]).not.toBe(english[key]);
    }
    expect(vietnamese.app).toEqual({
      sheets: 'Bảng tính',
      slides: 'Bài trình chiếu',
    });
  });
});

import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import vi_ from '../../messages/vi.json';
import {
  officeAppLoginTarget,
  officeAppWorkspacePath,
  resolveOfficeAppEntry,
} from '@/lib/office-app-entry';

const personal = { id: 'personal-id', name: 'Ada', personal: true };
const team = { id: 'team-id', name: 'Product Team', personal: false };
const other = { id: 'other-id', name: 'Archive', personal: false };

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

  describe.each([
    ['en', ''],
    ['vi', '/vi'],
  ] as const)('%s', (locale, prefix) => {
    it('opens the default workspace', async () => {
      expect(
        resolveOfficeAppEntry({
          app,
          locale,
          defaultWorkspace: personal,
          workspaces: [personal, team],
        })
      ).toEqual({
        kind: 'open',
        href: `${prefix}/personal/office/${app}`,
      });
    });

    it('lists every member workspace without a default, personal first, then by name', () => {
      const zeta = { id: 'zeta-id', name: 'Zeta', personal: false };
      const result = resolveOfficeAppEntry({
        app,
        locale,
        defaultWorkspace: null,
        workspaces: [zeta, team, personal, other, team],
      });
      expect(
        result.kind === 'select' && result.workspaces.map((w) => w.href)
      ).toEqual([
        `${prefix}/personal/office/${app}`,
        `${prefix}/other-id/office/${app}`,
        `${prefix}/team-id/office/${app}`,
        `${prefix}/zeta-id/office/${app}`,
      ]);
    });

    it('reports unavailable when the member has no workspace', () => {
      for (const workspaces of [[], null, undefined]) {
        expect(
          resolveOfficeAppEntry({
            app,
            locale,
            defaultWorkspace: null,
            workspaces,
          })
        ).toEqual({ kind: 'unavailable' });
      }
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

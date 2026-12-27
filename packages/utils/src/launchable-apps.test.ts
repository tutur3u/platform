// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getLaunchableApp,
  getLaunchableAppByHostname,
  getLaunchableAppByTitle,
  getLaunchableAppOrigin,
  LAUNCHABLE_APP_CATEGORIES,
  LAUNCHABLE_APPS,
  type LaunchableWorkspace,
  resolveLaunchableAppPath,
  resolveLaunchableAppUrl,
} from './launchable-apps';

vi.mock('./app-mounts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./app-mounts')>()),
  APEX_MIGRATION_ACTIVE: false,
}));

const personalWorkspace: LaunchableWorkspace = {
  id: 'workspace-id',
  name: 'Personal',
  personal: true,
};

const teamWorkspace: LaunchableWorkspace = {
  id: 'team-workspace',
  name: 'Team Workspace',
  personal: false,
};

afterEach(() => vi.unstubAllEnvs());

describe('launchable apps', () => {
  it('resolves apps by slug, title, and aliases', () => {
    expect(getLaunchableApp('calendar')?.title).toBe('Calendar');
    expect(getLaunchableApp('forms')).toMatchObject({
      appRoot: 'apps/forms',
      productionUrl: 'https://forms.tuturuuu.com',
      title: 'Forms',
    });
    expect(getLaunchableAppByTitle('Tuturuuu')?.slug).toBe('platform');
    expect(getLaunchableAppByTitle('questionnaires')?.slug).toBe('forms');
    expect(getLaunchableAppByTitle('repositories')?.slug).toBe('git');
    expect(getLaunchableAppByTitle('apps gateway')?.slug).toBe('apps');
  });

  it('launches Tools on its legacy origin before Apex activation', () => {
    const tools = getLaunchableApp('tools');
    expect(
      tools && getLaunchableAppOrigin(tools, { environment: 'production' })
    ).toBe('https://tools.tuturuuu.com');
  });

  it('switches Wiki workspace links only when the mount is active', () => {
    const options = {
      app: getLaunchableApp('wiki')!,
      environment: 'production' as const,
      workspace: teamWorkspace,
    };
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
    expect(resolveLaunchableAppUrl(options)).toBe(
      'https://tuturuuu.com/team-workspace/wiki'
    );
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    expect(resolveLaunchableAppUrl(options)).toBe(
      'https://tuturuuu.com/wiki/team-workspace'
    );
    expect(resolveLaunchableAppUrl({ ...options, path: '/p/guide' })).toBe(
      'https://tuturuuu.com/wiki/en/p/guide'
    );
    expect(resolveLaunchableAppUrl({ ...options, path: '/s' })).toBe(
      'https://tuturuuu.com/wiki/en/s'
    );
  });

  it.each([
    ['slides', 'office/slides'],
    ['sheets', 'office/sheets'],
  ])(
    'opens %s in Web until its mount is active, then at the apex mount',
    (slug, legacy) => {
      const options = {
        app: getLaunchableApp(slug)!,
        environment: 'production' as const,
        workspace: teamWorkspace,
      };
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
      expect(resolveLaunchableAppUrl(options)).toBe(
        `https://tuturuuu.com/team-workspace/${legacy}`
      );
      expect(resolveLaunchableAppUrl({ ...options, workspace: null })).toBe(
        `https://tuturuuu.com/personal/${legacy}`
      );
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', slug);
      expect(resolveLaunchableAppUrl(options)).toBe(
        `https://tuturuuu.com/${slug}/team-workspace`
      );
      // Only Wiki's public reader owns the bare p and s handles.
      expect(resolveLaunchableAppUrl({ ...options, path: '/p' })).toBe(
        `https://tuturuuu.com/${slug}/p`
      );
      expect(
        resolveLaunchableAppUrl({ ...options, environment: 'localhost' })
      ).toBe(
        `http://localhost:${slug === 'slides' ? 7849 : 7850}/team-workspace`
      );
    }
  );

  it('registers Documents at the apex /docs path, apart from the Docs site', () => {
    const documents = getLaunchableApp('documents');
    const docs = getLaunchableApp('docs');

    expect(documents).toMatchObject({
      appRoot: 'apps/docs-app',
      category: 'office',
      productionUrl: 'https://tuturuuu.com',
      title: 'Documents',
    });
    expect(docs?.productionUrl).toBe('https://docs.tuturuuu.com');
    expect(getLaunchableAppByTitle('docs')?.slug).toBe('docs');
    expect(getLaunchableAppByTitle('writing')?.slug).toBe('documents');
    expect(getLaunchableAppByHostname('tuturuuu.com')?.slug).toBe('platform');
    expect(
      resolveLaunchableAppUrl({
        app: documents!,
        environment: 'production',
      })
    ).toBe('https://tuturuuu.com/docs');
    expect(
      resolveLaunchableAppUrl({
        app: documents!,
        environment: 'production',
        workspace: personalWorkspace,
      })
    ).toBe('https://tuturuuu.com/personal/documents');
    expect(
      resolveLaunchableAppUrl({
        app: getLaunchableApp('shortener')!,
        environment: 'production',
        workspace: teamWorkspace,
      })
    ).toBe('https://tuturuuu.com/team-workspace/link-shortener');
    expect(
      resolveLaunchableAppUrl({
        app: getLaunchableApp('shortener')!,
        environment: 'production',
        workspace: null,
      })
    ).toBe('https://tuturuuu.com/personal/link-shortener');
  });

  it('opens the Docs satellite once its apex mount is active', () => {
    const documents = getLaunchableApp('documents')!;
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'docs-app');
    expect(
      resolveLaunchableAppUrl({
        app: documents,
        environment: 'production',
        workspace: personalWorkspace,
      })
    ).toBe('https://tuturuuu.com/docs/personal');
    expect(
      resolveLaunchableAppUrl({ app: documents, environment: 'production' })
    ).toBe('https://tuturuuu.com/docs/personal');
    vi.unstubAllEnvs();
    expect(
      resolveLaunchableAppUrl({
        app: documents,
        environment: 'localhost',
        workspace: personalWorkspace,
      })
    ).toBe('http://localhost:7848/personal');
  });

  it('resolves production and Portless hostnames', () => {
    expect(getLaunchableAppByHostname('calendar.tuturuuu.com')?.slug).toBe(
      'calendar'
    );
    expect(getLaunchableAppByHostname('finance.tuturuuu.localhost')?.slug).toBe(
      'finance'
    );
    expect(getLaunchableAppByHostname('localhost:7808')?.slug).toBe('finance');
  });

  it('keeps retired apps out of the catalog and pins category overrides', () => {
    expect(LAUNCHABLE_APPS.map((app) => app.slug)).not.toContain('external');
    expect(LAUNCHABLE_APPS.map((app) => app.slug)).not.toContain('playground');
    expect(LAUNCHABLE_APP_CATEGORIES).not.toContain('core');
    expect(LAUNCHABLE_APP_CATEGORIES).not.toContain('content');
    expect(LAUNCHABLE_APP_CATEGORIES).not.toContain('developer');
    expect(LAUNCHABLE_APP_CATEGORIES).toContain('miscellaneous');
    expect(getLaunchableApp('external')).toBeNull();
    expect(getLaunchableApp('playground')).toBeNull();
    expect(getLaunchableApp('platform')?.category).toBe('productivity');
    expect(getLaunchableApp('git')).toMatchObject({
      defaultPath: '/tutur3u/platform',
      localhostOrigin: 'http://localhost:7830',
      productionUrl: 'https://git.tuturuuu.com',
    });
    expect(getLaunchableApp('apps')?.category).toBe('miscellaneous');
    expect(getLaunchableApp('cms')?.category).toBe('operations');
    expect(getLaunchableApp('rewise')?.category).toBe('ai');
    expect(getLaunchableApp('wiki')).toMatchObject({
      category: 'knowledge',
      title: 'Tuturuuu Wiki',
    });
    expect(
      LAUNCHABLE_APPS.filter((app) => app.category === 'office').map(
        (app) => app.slug
      )
    ).toEqual(['documents', 'slides', 'sheets']);
    expect(getLaunchableApp('docs')?.category).toBe('miscellaneous');
    expect(getLaunchableApp('tools')?.category).toBe('miscellaneous');
    expect(getLaunchableApp('shortener')?.category).toBe('miscellaneous');
    expect(
      LAUNCHABLE_APPS.filter((app) => app.category === 'productivity').map(
        (app) => app.slug
      )[0]
    ).toBe('platform');
    expect(
      LAUNCHABLE_APPS.filter((app) => app.category === 'operations').map(
        (app) => app.slug
      )
    ).not.toContain('apps');
    expect(
      LAUNCHABLE_APPS.filter((app) => app.category === 'miscellaneous').map(
        (app) => app.slug
      )[0]
    ).toBe('apps');
  });

  it('resolves production, Portless, and local origins', () => {
    const app = getLaunchableApp('calendar');

    expect(app).not.toBeNull();
    expect(getLaunchableAppOrigin(app!, { environment: 'production' })).toBe(
      'https://calendar.tuturuuu.com'
    );
    expect(getLaunchableAppOrigin(app!, { environment: 'portless' })).toBe(
      'https://calendar.tuturuuu.localhost'
    );
    expect(getLaunchableAppOrigin(app!, { environment: 'localhost' })).toBe(
      'http://localhost:7806'
    );

    const meet = getLaunchableApp('meet');
    expect(meet).not.toBeNull();
    expect(getLaunchableAppOrigin(meet!, { environment: 'production' })).toBe(
      'https://meet.tuturuuu.com'
    );

    const docs = getLaunchableApp('docs');
    expect(docs).not.toBeNull();
    expect(getLaunchableAppOrigin(docs!, { environment: 'production' })).toBe(
      'https://docs.tuturuuu.com'
    );
    expect(getLaunchableAppOrigin(docs!, { environment: 'portless' })).toBe(
      'https://docs.tuturuuu.localhost'
    );
  });

  it('detects Portless dev from the current origin', () => {
    const app = getLaunchableApp('tasks');

    expect(app).not.toBeNull();
    expect(
      getLaunchableAppOrigin(app!, {
        currentOrigin: 'https://calendar.tuturuuu.localhost',
      })
    ).toBe('https://tasks.tuturuuu.localhost');

    expect(
      getLaunchableAppOrigin(app!, {
        currentOrigin: 'https://tuturuuu.localhost:1355',
      })
    ).toBe('https://tasks.tuturuuu.localhost:1355');
  });

  it('preserves the Portless proxy port in full app URLs', () => {
    const app = getLaunchableApp('tasks');

    expect(app).not.toBeNull();
    expect(
      resolveLaunchableAppUrl({
        app: app!,
        currentOrigin: 'https://tuturuuu.localhost:1355',
        searchParams: { source: 'sidebar-apps' },
        workspace: teamWorkspace,
      })
    ).toBe(
      'https://tasks.tuturuuu.localhost:1355/team-workspace/tasks?source=sidebar-apps'
    );
  });

  it('uses default paths when no workspace is provided', () => {
    const app = getLaunchableApp('learn');

    expect(app).not.toBeNull();
    expect(resolveLaunchableAppPath({ app: app! })).toBe('/dashboard');
  });

  it('uses workspace-aware paths and personal slugs', () => {
    const platform = getLaunchableApp('platform');
    const tasks = getLaunchableApp('tasks');
    const meet = getLaunchableApp('meet');

    expect(platform).not.toBeNull();
    expect(tasks).not.toBeNull();
    expect(meet).not.toBeNull();
    expect(
      resolveLaunchableAppPath({
        app: platform!,
        workspace: personalWorkspace,
      })
    ).toBe('/personal');
    expect(
      resolveLaunchableAppPath({
        app: tasks!,
        workspace: teamWorkspace,
      })
    ).toBe('/team-workspace/tasks');
    expect(
      resolveLaunchableAppPath({
        app: meet!,
        workspace: teamWorkspace,
      })
    ).toBe('/workspace/team-workspace');
  });

  it('lets callers override workspace path resolution', () => {
    const app = getLaunchableApp('calendar');

    expect(app).not.toBeNull();
    expect(
      resolveLaunchableAppPath({
        app: app!,
        workspace: teamWorkspace,
        workspacePathResolver: (workspace) => `/custom/${workspace.id}`,
      })
    ).toBe('/custom/team-workspace');
  });

  it('resolves full URLs with paths and search params', () => {
    const app = getLaunchableApp('finance');

    expect(app).not.toBeNull();
    expect(
      resolveLaunchableAppUrl({
        app: app!,
        environment: 'production',
        searchParams: {
          source: 'command',
          tag: ['a', 'b'],
        },
        workspace: personalWorkspace,
      })
    ).toBe('https://finance.tuturuuu.com/personal?source=command&tag=a&tag=b');
  });
});

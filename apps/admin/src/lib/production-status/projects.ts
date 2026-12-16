/**
 * Every production surface the status board probes. Platform entries mirror
 * scripts/ci/production-fleet.mjs (projects.test.ts keeps every public
 * build-info identity there listed here); external products live in other
 * repositories, so their commits are shown but never compared with main.
 */

export type ProjectGroup = 'web' | 'satellite' | 'external';

export type ProjectProbe =
  /** A JSON build-info endpoint (`commitHash`/`commit`, `builtAt`, `version`). */
  | { kind: 'build-info'; url: string }
  /** Any response from a Web Vinext family carries `x-tuturuuu-build`. */
  | { kind: 'build-header'; url: string }
  /**
   * The admin app reports its own build in-process; `url` is the public
   * build-info identity the publication fleet checks for the same build.
   */
  | { kind: 'self'; url: string }
  /** No public identity exists; the board says so instead of guessing. */
  | { kind: 'none' };

export interface ProductionProject {
  id: string;
  name: string;
  group: ProjectGroup;
  /** Where a person opens the product; null when it has no public route. */
  href: string | null;
  probe: ProjectProbe;
  /** Held from production publication by policy; drift is expected. */
  held?: boolean;
}

const buildInfo = (origin: string): ProjectProbe => ({
  kind: 'build-info',
  url: `${origin}/api/build-info`,
});

const family = (id: string, name: string, path: string): ProductionProject => ({
  id: `web-${id}`,
  name,
  group: 'web',
  href: 'https://tuturuuu.com',
  probe: { kind: 'build-header', url: `https://tuturuuu.com${path}` },
});

const satellite = (
  id: string,
  name: string,
  origin: string,
  extra: Partial<ProductionProject> = {}
): ProductionProject => ({
  id,
  name,
  group: 'satellite',
  href: origin,
  probe: buildInfo(origin),
  ...extra,
});

/** A platform app with no public build marker, listed so nothing is hidden. */
const unproven = (
  id: string,
  name: string,
  extra: Partial<ProductionProject> = {}
): ProductionProject => ({
  id,
  name,
  group: 'satellite',
  href: null,
  probe: { kind: 'none' },
  ...extra,
});

const external = (
  id: string,
  name: string,
  origin: string
): ProductionProject => ({
  id,
  name,
  group: 'external',
  href: origin,
  probe: buildInfo(origin),
});

export const PRODUCTION_PROJECTS: readonly ProductionProject[] = [
  family('api-core', 'Web · api-core', '/api/build-info'),
  family('api-ops', 'Web · api-ops', '/api/cron'),
  family('public-auth', 'Web · public-auth', '/login'),
  family('dashboard', 'Web · dashboard', '/internal'),
  family('dashboard-apps', 'Web · dashboard-apps', '/internal/tasks'),
  family('web-rest', 'Web · web-rest', '/changelog'),
  {
    id: 'gateway',
    name: 'Gateway',
    group: 'web',
    href: 'https://tuturuuu.com',
    probe: { kind: 'none' },
  },
  {
    id: 'admin',
    name: 'Admin',
    group: 'satellite',
    href: 'https://tuturuuu.com/admin',
    probe: { kind: 'self', url: 'https://tuturuuu.com/admin/api/build-info' },
  },
  satellite('tasks', 'Tasks', 'https://tasks.tuturuuu.com'),
  satellite('calendar', 'Calendar', 'https://calendar.tuturuuu.com'),
  satellite('finance', 'Finance', 'https://finance.tuturuuu.com'),
  satellite('mail', 'Mail', 'https://mail.tuturuuu.com'),
  satellite('meet', 'Meet', 'https://meet.tuturuuu.com'),
  {
    id: 'meet-realtime',
    name: 'Meet realtime',
    group: 'satellite',
    href: 'https://meet.tuturuuu.com',
    probe: { kind: 'none' },
  },
  satellite('apps', 'Apps', 'https://apps.tuturuuu.com'),
  satellite('drive', 'Drive', 'https://drive.tuturuuu.com'),
  satellite('contacts', 'Contacts', 'https://tuturuuu.com/contacts'),
  satellite('learn', 'Learn', 'https://learn.tuturuuu.com'),
  satellite('teach', 'Teach', 'https://teach.tuturuuu.com'),
  satellite('lms', 'LMS', 'https://tuturuuu.com/lms'),
  satellite('nova', 'Nova', 'https://tuturuuu.com/nova'),
  satellite('tools', 'Tools', 'https://tools.tuturuuu.com'),
  satellite('roadmap', 'Roadmap', 'https://tuturuuu.com/roadmap'),
  satellite('docs-app', 'Docs app', 'https://tuturuuu.com/docs'),
  satellite('slides', 'Slides', 'https://tuturuuu.com/slides'),
  satellite('sheets', 'Sheets', 'https://tuturuuu.com/sheets'),
  satellite('marketing', 'Marketing', 'https://marketing.tuturuuu.com'),
  satellite('workspace', 'Workspace', 'https://workspace.tuturuuu.com'),
  satellite('chat', 'Chat', 'https://tuturuuu.com/chat'),
  satellite('forms', 'Forms', 'https://tuturuuu.com/forms'),
  satellite('inventory', 'Inventory', 'https://inventory.tuturuuu.com'),
  satellite('pay', 'Pay', 'https://pay.tuturuuu.com'),
  satellite('cms', 'CMS', 'https://tuturuuu.com/cms'),
  satellite('storefront', 'Storefront', 'https://store.tuturuuu.com'),
  satellite('rewise', 'Rewise', 'https://rewise.tuturuuu.com'),
  satellite('ai', 'AI', 'https://ai.tuturuuu.com'),
  satellite('git', 'Git', 'https://git.tuturuuu.com'),
  satellite('shortener', 'Shortener', 'https://ttr.gg'),
  satellite('track', 'Track', 'https://track.tuturuuu.com'),
  satellite('wiki', 'Wiki', 'https://tuturuuu.com/wiki'),
  satellite('research', 'Research', 'https://tuturuuu.com/research'),
  unproven('mastermind', 'Mastermind'),
  unproven('lettin', 'Lettin', { held: true }),
  unproven('hive', 'Hive', { held: true }),
  unproven('mind', 'Mind', { held: true }),
  unproven('whiteboards', 'Whiteboards', { held: true }),
  unproven('playground', 'Playground'),
  unproven('office', 'Office'),
  unproven('colab', 'Colab', { held: true }),
  unproven('parley', 'Parley', { held: true }),
  {
    id: 'docs',
    name: 'Docs',
    group: 'satellite',
    href: 'https://docs.tuturuuu.com',
    probe: { kind: 'none' },
  },
  external('edufest', 'EduFest hall', 'https://showcase.ieeai.net/edufest'),
  external('ieeai-admin', 'ieeai.net admin', 'https://ieeai.net/admin'),
  external('upskii-app', 'Upskii app', 'https://app.upskii.com'),
  external('upskii-learn', 'Upskii learn', 'https://learn.upskii.com'),
  external('upskii-educator', 'Upskii educator', 'https://educator.upskii.com'),
  external('upskii-admin', 'Upskii admin', 'https://admin.upskii.com'),
];

import {
  CircleCheckBig,
  FlaskConical,
  Gauge,
  House,
  type LucideIcon,
  Settings,
  Sparkles,
  Upload,
  Video,
} from '@tuturuuu/icons';
import type { ResearchMessages } from './i18n';

/** The project's tasks, in the order people do them. */
export const RESEARCH_TASKS = [
  'home',
  'add',
  'review',
  'explore',
  'quality',
  'sessions',
  'settings',
] as const;
export type ResearchTask = (typeof RESEARCH_TASKS)[number];

/**
 * Every Research route needs the actor to be a member of the workspace and
 * the workspace's `research_app` flag; there is no per-task permission yet.
 */
export type ResearchPermission = 'research_app';

export interface ResearchNavItem {
  id: ResearchTask;
  label: keyof ResearchMessages['nav'];
  icon: LucideIcon;
  /** Router path, relative to the `/research` mount. */
  href: string;
  /** Paths that keep this item active. */
  aliases: string[];
  permissions: ResearchPermission[];
}

const ICONS: Record<ResearchTask, LucideIcon> = {
  home: House,
  add: Upload,
  review: CircleCheckBig,
  explore: Sparkles,
  quality: Gauge,
  sessions: Video,
  settings: Settings,
};

/** Shown in the phone dock; the rest sit behind More. */
export const DOCK_TASKS: readonly ResearchTask[] = [
  'home',
  'add',
  'review',
  'explore',
];

export const PROJECT_ICON = FlaskConical;

/** Typed router targets for each task. */
export const TASK_ROUTES = {
  home: '/$locale/$wsId/$projectId/home',
  add: '/$locale/$wsId/$projectId/add',
  review: '/$locale/$wsId/$projectId/review',
  explore: '/$locale/$wsId/$projectId/explore',
  quality: '/$locale/$wsId/$projectId/quality',
  sessions: '/$locale/$wsId/$projectId/sessions',
  settings: '/$locale/$wsId/$projectId/settings',
} as const satisfies Record<ResearchTask, string>;

export function researchProjectBase(
  locale: string,
  wsId: string,
  projectId: string
) {
  return `/${locale}/${wsId}/${projectId}`;
}

export function researchProjectNavigation(
  locale: string,
  wsId: string,
  projectId: string
): ResearchNavItem[] {
  const base = researchProjectBase(locale, wsId, projectId);
  return RESEARCH_TASKS.map((id) => ({
    id,
    label: id,
    icon: ICONS[id],
    href: `${base}/${id}`,
    aliases:
      id === 'home'
        ? [base, `${base}/home`]
        : [`${base}/${id}`, `${base}/${id}/*`],
    permissions: ['research_app'],
  }));
}

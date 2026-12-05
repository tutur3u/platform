import { notFound, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { getCookie, getRequest, setCookie } from '@tanstack/react-start/server';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { z } from 'zod';
import {
  isResearchLocale,
  RESEARCH_BASE,
  type ResearchLocale,
  researchLoginDestination,
} from '../../cloudflare/routing';
import { stubResearchAdapter } from './adapter';
import {
  chooseLandingWorkspace,
  LAST_WORKSPACE_COOKIE,
  parseLastWorkspace,
} from './landing';
import { buildHomeViewModel } from './view-model';

const slug = z.string().trim().min(1).max(128);
const workspaceInput = z.object({ wsId: slug });
const projectInput = z.object({ wsId: slug, projectId: slug });

/** Locale from the NEXT_LOCALE cookie, then Accept-Language, then English. */
export function negotiateLocale(
  cookie: string | null,
  acceptLanguage: string | null
): ResearchLocale {
  const fromCookie = cookie?.match(
    /(?:^|;\s*)NEXT_LOCALE=(en|vi)(?:;|$)/u
  )?.[1];
  if (isResearchLocale(fromCookie)) return fromCookie;
  const preferred = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', quality] = part.trim().split(';');
      return {
        locale: tag.toLowerCase().split('-')[0],
        weight: quality ? Number(quality.trim().slice(2)) : 1,
      };
    })
    .filter(({ weight }) => weight > 0 && weight <= 1)
    .sort((a, b) => b.weight - a.weight)
    .find(({ locale }) => isResearchLocale(locale))?.locale;
  return preferred === 'vi' ? 'vi' : 'en';
}

export const loadLocale = createServerFn({ method: 'GET' }).handler(() => {
  const request = getRequest();
  return negotiateLocale(
    request.headers.get('cookie'),
    request.headers.get('accept-language')
  );
});

/** Answer for a signed-out caller; the route sends them to sign in. */
export const SIGNED_OUT = { kind: 'signed-out' } as const;

/**
 * Every Research server function authorizes on its own: route loaders are
 * not a security boundary because server functions are callable directly.
 * Not-found covers non-members and workspaces without `research_app`, so a
 * denied caller cannot tell a workspace or project exists.
 */
async function requireAccess(wsId: string) {
  const { readResearchAccess } = await import('./access.server');
  const { access, user } = await readResearchAccess(wsId);
  if (access.kind === 'not-found') throw notFound();
  if (access.kind === 'allowed') {
    setCookie(LAST_WORKSPACE_COOKIE, access.workspaceId, {
      path: RESEARCH_BASE,
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 180,
    });
  }
  return { access, user };
}

/**
 * Where `/research` lands: the last-used workspace with Research on, then the
 * first member workspace with it, else not-found.
 */
export const loadLandingWorkspace = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { listMemberWorkspaceIds, readResearchAccess, readResearchUser } =
      await import('./access.server');
    const user = await readResearchUser();
    if (!user) return SIGNED_OUT;
    const workspaceId = await chooseLandingWorkspace({
      lastUsed: parseLastWorkspace(getCookie(LAST_WORKSPACE_COOKIE)),
      memberWorkspaceIds: await listMemberWorkspaceIds(user.id),
      isAllowed: async (candidate) =>
        (await readResearchAccess(candidate, user)).access.kind === 'allowed',
    });
    if (!workspaceId) throw notFound();
    return { kind: 'ok' as const, wsId: toWorkspaceSlug(workspaceId) };
  }
);

export const loadWorkspaceProjects = createServerFn({ method: 'GET' })
  .validator(workspaceInput)
  .handler(async ({ data }) => {
    const { access } = await requireAccess(data.wsId);
    if (access.kind === 'signed-out') return SIGNED_OUT;
    return {
      kind: 'ok' as const,
      projects: await stubResearchAdapter.listProjects(access.workspaceId),
    };
  });

export const loadProject = createServerFn({ method: 'GET' })
  .validator(projectInput)
  .handler(async ({ data }) => {
    const { access } = await requireAccess(data.wsId);
    if (access.kind === 'signed-out') return SIGNED_OUT;
    const snapshot = await stubResearchAdapter.getProjectSnapshot(
      access.workspaceId,
      data.projectId
    );
    if (!snapshot) throw notFound();
    return {
      kind: 'ok' as const,
      project: snapshot.project,
      reviewCount: Math.max(0, Math.floor(snapshot.factsWaiting)),
    };
  });

export const loadProjectHome = createServerFn({ method: 'GET' })
  .validator(projectInput)
  .handler(async ({ data }) => {
    const { access } = await requireAccess(data.wsId);
    if (access.kind === 'signed-out') return SIGNED_OUT;
    const snapshot = await stubResearchAdapter.getProjectSnapshot(
      access.workspaceId,
      data.projectId
    );
    if (!snapshot) throw notFound();
    return { kind: 'ok' as const, home: buildHomeViewModel(snapshot) };
  });

/**
 * Settings stay read-only unless the actor holds the workspace's admin or
 * settings permission; plain members never edit data boundaries or models.
 */
export const loadProjectSettings = createServerFn({ method: 'GET' })
  .validator(projectInput)
  .handler(async ({ data }) => {
    const { access, user } = await requireAccess(data.wsId);
    if (access.kind === 'signed-out' || !user) return SIGNED_OUT;
    const snapshot = await stubResearchAdapter.getProjectSnapshot(
      access.workspaceId,
      data.projectId
    );
    if (!snapshot) throw notFound();
    const { readCanManageSettings } = await import('./access.server');
    return {
      kind: 'ok' as const,
      canManage: await readCanManageSettings(access.workspaceId, user),
    };
  });

/** Sends a signed-out visitor to central sign-in, returning here after. */
export function signInRedirect(publicHref: string): never {
  throw redirect({ href: researchLoginDestination(publicHref).href });
}

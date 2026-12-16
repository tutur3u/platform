import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..'
);

const satelliteRouteRoots = [
  'apps/web/src/app/api/v1/user/onboarding-progress/route.ts',
  'apps/web/src/legacy-api-routes/v1/notifications/[id]/route.ts',
  'apps/web/src/legacy-api-routes/v1/notifications/[id]/metadata/route.ts',
  // tulearn + guest course routes now live in apps/learn.
  'apps/learn/src/app/api/v1/tulearn',
  'apps/learn/src/app/api/v1/course',
  'apps/learn/src/app/api/v1/workspaces/[wsId]/tulearn',
  // teach routes now live in apps/teach (they opt into app-session auth via the
  // explicit { targetApp: 'teach' } object form, which this inventory's opt-in
  // regex intentionally does not scan; teach was not covered here previously).
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/users/groups',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/time-tracking',
  // Calendar routes migrated to the dedicated calendar app (apps/calendar).
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/chat',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/encryption',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/storage',
  'apps/web/src/app/api/v1/workspaces/[wsId]/storage',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/inventory',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/mail',
  // Mind routes migrated to the dedicated mind app (apps/mind).
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/user-groups/[groupId]/modules',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/user-groups/[groupId]/module-order',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/user-groups/[groupId]/module-groups',
  'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/user-profile-links',
  'apps/web/src/legacy-api-routes/v1/users/me/profile',
  'apps/web/src/app/api/v1/users/me/avatar',
  'apps/web/src/legacy-api-routes/v1/users/me/email',
];

const satelliteAppApiRoots = [
  // apps/learn now owns its migrated tulearn API routes; it is no longer a thin
  // proxy-only satellite, so it is excluded from the local-API allowlist.
  // apps/teach now owns its migrated teach/education API routes; it is no longer
  // a thin proxy-only satellite, so it is excluded from the local-API allowlist.
  'apps/chat/src/app/api',
  // apps/inventory now owns its migrated inventory API routes; it is no longer a
  // thin proxy-only satellite, so it is excluded from the local-API allowlist.
  'apps/drive/src/app/api',
  'apps/whiteboards/src/app/api',
  'apps/meet/src/app/api',
  // apps/mail now owns its migrated mail API routes; it is no longer a thin
  // proxy-only satellite, so it is excluded from the local-API allowlist.
  // apps/mind now owns its migrated mind API routes; it is no longer a
  // thin proxy-only satellite, so it is excluded from the local-API allowlist.
];

const registeredSatelliteApps = [
  'calendar',
  'tasks',
  'mail',
  'learn',
  'teach',
  'pay',
  'contacts',
  'inventory',
  'chat',
  'mind',
  'hive',
  'drive',
  'whiteboards',
  'finance',
  'cms',
  'rewise',
  'track',
  'nova',
  'meet',
] as const;

const coordinatedCookieApps = [
  'learn',
  'teach',
  'pay',
  'contacts',
  'inventory',
  'chat',
  'mind',
  'hive',
] as const;

const supabaseFirstCookieApps = registeredSatelliteApps;

// Rewise pages redirect to Mira on Web, so no page token handoff runs there.
const pageRedirectOnlySatelliteApps = new Set(['rewise']);

/** Apps whose apex mount runs the strict shared-session check. */
const apexMountedSessionApps = new Set<string>(['mind']);

const allowedSatelliteLocalApiRoutes = new Set([
  // The build marker is deliberately local to every app. It answers "which
  // commit is this deployment actually running?", which cannot be proxied: the
  // whole point is to identify *this* app's bundle. Satellites are where that
  // question bites hardest, since a cancelled deploy can leave one serving a
  // commit that was merged but never built.
  'apps/chat/src/app/api/build-info/route.ts',
  'apps/drive/src/app/api/build-info/route.ts',
  'apps/whiteboards/src/app/api/build-info/route.ts',
  'apps/meet/src/app/api/build-info/route.ts',
  // Meet transcription executes on its Cloudflare Worker. These handlers use
  // the independently tested Meet app-session and workspace/creator guard.
  'apps/meet/src/app/api/meet-call/[meetingId]/token/route.ts',
  // Read-only room policy is signed against Meet's Cloudflare Durable Object.
  'apps/meet/src/app/api/meet-call/[meetingId]/state/route.ts',
  // Admitted participants can read the room's tier and included features.
  'apps/meet/src/app/api/meet-call/[meetingId]/workspace-tier/route.ts',
  // Host-only public projection policy is persisted in the Meet room Durable Object.
  'apps/meet/src/app/api/meet-call/[meetingId]/public-info/route.ts',
  // Host-only room settings, decided and stored by the Meet room Durable Object.
  'apps/meet/src/app/api/meet-call/[meetingId]/settings/route.ts',
  // Account-free guest join: host opt-in, plan check and per-room rate limit in
  // meet-core guest-access, admitted through the room lobby.
  'apps/meet/src/app/api/meet-call/[meetingId]/guest/route.ts',
  // Account-free jigsaw human check: per-network, cross-meeting and per-room
  // budgets, adaptive abuse scoring, sealed single-use challenges and passes.
  'apps/meet/src/app/api/meet-call/[meetingId]/guest/human-check/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/guest/human-check/verify/route.ts',
  // Meet QA guest issuance and revocation require API-only bearer auth for
  // verified root staff operators with manage_qa_test_users.
  'apps/meet/src/app/api/meet-call/[meetingId]/guest/qa-session/route.ts',
  // Meet room services use app-session auth plus the signed Durable Object admission/admin policy.
  'apps/meet/src/app/api/meet-call/[meetingId]/assistant/route.ts',
  // Room AI settings: Meet app-session auth via roomRoute (guests refused); only the
  // hosting workspace owner or a member creator can PATCH, others read neutral defaults.
  'apps/meet/src/app/api/meet-call/[meetingId]/ai-settings/route.ts',
  // Requester-only AI: no room history or room publication.
  'apps/meet/src/app/api/meet-call/[meetingId]/assistant/personal/route.ts',
  // Owner-only review of server-held Mira continuations on the Meet Worker.
  'apps/meet/src/app/api/meet-call/[meetingId]/assistant/review/route.ts',
  // Host/co-host Mira activity drafting uses Meet app-session auth plus the room Durable Object activities.authorize check.
  'apps/meet/src/app/api/meet-call/[meetingId]/live-activities/mira-draft/route.ts',
  // Host/co-host Mira assessment analysis uses Meet app-session auth, AI data consent, and the room Durable Object activities.assessment.analysis.authorize check.
  'apps/meet/src/app/api/meet-call/[meetingId]/live-activities/mira-analysis/route.ts',
  // Meet seated hosts and co-hosts with Parley access can list published scenario previews,
  // lock an activity snapshot (host-only), read immutable session cards, and record facilitator-only notes.
  'apps/meet/src/app/api/meet-call/[meetingId]/parley-scenarios/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/parley-scenarios/snapshot/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/scenario/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/scenario/notes/route.ts',
  // Admitted participants read the room Mira notice and record their own choice.
  'apps/meet/src/app/api/meet-call/[meetingId]/mira-room/route.ts',
  // Signed-in Meet users withdraw their own account-level Mira confirmation
  // (Meet app session, same-origin, strict body, own marker only).
  'apps/meet/src/app/api/meet-mira/account/route.ts',
  // Admitted participants read the live transcript notice and record their own choice.
  'apps/meet/src/app/api/meet-call/[meetingId]/transcript-consent/route.ts',
  // Signed-in hosts can inspect pending consent and nudge from the same origin.
  'apps/meet/src/app/api/meet-call/[meetingId]/transcript-consent/host/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/costs/route.ts',
  // Host and co-host attendance. App session plus the host or workspace-admin check.
  // Rows live in a private table. The service client reads them after that check.
  'apps/meet/src/app/api/meet-call/[meetingId]/attendance/route.ts',
  // Read-only room AI usage and analytics: Meet app session through roomRoute,
  // then the room host/admin or AI-settings manager check. No workspace access.
  'apps/meet/src/app/api/meet-call/[meetingId]/ai-usage/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/analytics/route.ts',
  // Class timer commands recheck the current host or co-host, then forward a
  // short-lived server credential. The browser socket cannot run them.
  'apps/meet/src/app/api/meet-call/[meetingId]/class-timer/route.ts',
  // Classroom tools require workspace opt-in and a scoped, admitted room service.
  'apps/meet/src/app/api/meet-call/[meetingId]/classroom-tools/route.ts',
  // Persisted activity instances per workspace + meeting series: Meet session,
  // room admission proof, and workspace-member / host-admin checks.
  'apps/meet/src/app/api/meet-call/[meetingId]/activity-instances/route.ts',
  // Workspace items the caller may share into the call: Meet app session,
  // anonymous guests refused, workspace member only, room admission proof.
  'apps/meet/src/app/api/meet-call/[meetingId]/workspace-items/route.ts',
  // Embedded Doc, Sheet or Slide deck content and its sharing settings: the same
  // room route, guests refused, workspace read access required.
  'apps/meet/src/app/api/meet-call/[meetingId]/workspace-items/content/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/workspace-items/share/route.ts',
  // Activity results and the manager-only AI feedback draft: Meet session,
  // anonymous guests refused, role decided by the activity RPCs.
  'apps/meet/src/app/api/meet-call/[meetingId]/activity-results/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/activity-results/ai-feedback/route.ts',
  // Persistent whiteboards: app session or guest room token, a room admission
  // proof, then the link's guest access and live membership decide the role.
  'apps/meet/src/app/api/meet-call/[meetingId]/whiteboard/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/files/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/[launchId]/extended/responses/[responseId]/files/[uploadId]/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/[launchId]/extended/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/[launchId]/extended/submit/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/[launchId]/extended/uploads/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/[launchId]/prefill/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/[launchId]/submit/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/catalog/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/published/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/results/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/forms/route.ts',
  // Collaboration requires Meet room admission; preview assets use scoped capabilities.
  'apps/meet/src/app/api/meet-call/[meetingId]/document/route.ts',
  // Polls and Quiz Arena authorize the Meet satellite session and use signed
  // room commands for participant admission and host-only actions.
  'apps/meet/src/app/api/meet-call/[meetingId]/polls/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/quiz-arena/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/programming/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/programming/preview/[port]/[[...path]]/route.ts',
  'apps/meet/src/app/api/meet-call/[meetingId]/recording/route.ts',
  // Post-call rating uses the signed Meet session; the room Durable Object
  // admits only the host or accounts it recorded as admitted, including after
  // the room ends, and reads or writes only the caller's own record.
  'apps/meet/src/app/api/meet-call/[meetingId]/rating/route.ts',
  // In-call title edits preserve scheduling fields and require the creator.
  'apps/meet/src/app/api/meet-call/[meetingId]/title/route.ts',
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/route.ts',
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/chunks/route.ts',
  // Reviewed note follow-ups use the Meet session and recheck destination permissions.
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/followups/route.ts',
  // Per-speaker transcription controls authorize the Meet session actor, act
  // only on the caller's own stream and choice, and resolve the workspace and
  // meeting server-side; mode changes need the host or a co-host.
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/self/choice/route.ts',
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/self/mode/route.ts',
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/self/open/route.ts',
  'apps/meet/src/app/api/meet-ai/[wsId]/[meetingId]/self/renew/route.ts',
  // The room outbox delivery accepts only the realtime room's signed
  // self-outbox service credential, never a user session.
  'apps/meet/src/app/api/meet-ai/self/outbox/route.ts',
  // Realtime room cleanup: signed cleanup service credential only, no user session or actor.
  // It deletes only that room's Meet/Chat keys in the meeting creator's personal workspace.
  'apps/meet/src/app/api/meet-call/chat-upload-deletes/route.ts',
  // Live provider sessions are owned by the Meet Worker; private memory is owner-scoped.
  'apps/meet/src/app/api/meet-live/[meetingId]/route.ts',
  'apps/meet/src/app/api/meet-live/[meetingId]/review/route.ts',
  'apps/meet/src/app/api/meet-live/memory/route.ts',
  // The meeting record, Project links and since-last-time read and write
  // through the Meet session; reads need full membership and writes need the
  // host or a workspace admin, plus manage_projects to link a Project.
  'apps/meet/src/app/api/meet-record/[wsId]/[meetingId]/route.ts',
  'apps/meet/src/app/api/meet-record/[wsId]/[meetingId]/projects/route.ts',
  'apps/meet/src/app/api/meet-record/[wsId]/[meetingId]/since/route.ts',
  'apps/learn/src/app/api/auth/logout/route.ts',
  'apps/learn/src/app/api/auth/refresh-app-session/route.ts',
  'apps/learn/src/app/api/auth/verify-app-token/route.ts',
  'apps/teach/src/app/api/auth/logout/route.ts',
  'apps/teach/src/app/api/auth/refresh-app-session/route.ts',
  'apps/teach/src/app/api/auth/verify-app-token/route.ts',
  'apps/chat/src/app/api/auth/logout/route.ts',
  'apps/chat/src/app/api/auth/refresh-app-session/route.ts',
  'apps/chat/src/app/api/auth/verify-app-token/route.ts',
  'apps/inventory/src/app/api/auth/logout/route.ts',
  'apps/inventory/src/app/api/auth/refresh-app-session/route.ts',
  'apps/inventory/src/app/api/auth/verify-app-token/route.ts',
  'apps/drive/src/app/api/auth/logout/route.ts',
  'apps/whiteboards/src/app/api/auth/logout/route.ts',
  'apps/drive/src/app/api/auth/refresh-app-session/route.ts',
  'apps/whiteboards/src/app/api/auth/refresh-app-session/route.ts',
  'apps/drive/src/app/api/auth/verify-app-token/route.ts',
  'apps/whiteboards/src/app/api/auth/verify-app-token/route.ts',
  'apps/drive/src/app/api/workspaces/[wsId]/route.ts',
  'apps/whiteboards/src/app/api/workspaces/[wsId]/route.ts',
  'apps/drive/src/app/api/v1/workspaces/[wsId]/ai/credits/route.ts',
  'apps/whiteboards/src/app/api/v1/workspaces/[wsId]/ai/credits/route.ts',
  'apps/drive/src/app/api/v1/workspaces/[wsId]/avatar/route.ts',
  'apps/whiteboards/src/app/api/v1/workspaces/[wsId]/avatar/route.ts',
  'apps/drive/src/app/api/v1/workspaces/[wsId]/avatar/upload-url/route.ts',
  'apps/whiteboards/src/app/api/v1/workspaces/[wsId]/avatar/upload-url/route.ts',
  'apps/mail/src/app/api/auth/logout/route.ts',
  'apps/mail/src/app/api/auth/refresh-app-session/route.ts',
  'apps/mail/src/app/api/auth/verify-app-token/route.ts',
  'apps/meet/src/app/api/auth/logout/route.ts',
  'apps/meet/src/app/api/auth/refresh-app-session/route.ts',
  'apps/meet/src/app/api/auth/verify-app-token/route.ts',
  'apps/mind/src/app/api/auth/logout/route.ts',
  'apps/mind/src/app/api/auth/refresh-app-session/route.ts',
  'apps/mind/src/app/api/auth/verify-app-token/route.ts',
]);

function walkRouteFiles(relativePath: string): string[] {
  const absolutePath = resolve(repoRoot, relativePath);

  if (!existsSync(absolutePath)) return [];

  const stat = statSync(absolutePath);
  if (stat.isFile()) {
    return absolutePath.endsWith('/route.ts') ? [absolutePath] : [];
  }

  return readdirSync(absolutePath)
    .flatMap((entry) => walkRouteFiles(join(relativePath, entry)))
    .filter((file) => file.endsWith('/route.ts'));
}

function relative(file: string) {
  return file.replace(`${repoRoot}/`, '');
}

describe('satellite app-session route inventory', () => {
  it('keeps satellite-consumed withSessionAuth routes opted into app-session auth', () => {
    const failures = satelliteRouteRoots
      .flatMap(walkRouteFiles)
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        const wrapperCount = (
          source.match(/export\s+const\s+\w+\s*=\s*withSessionAuth/g) ?? []
        ).length;

        if (wrapperCount === 0) return [];

        const optInCount = (
          source.match(/allowAppSessionAuth:\s*(?:true|[A-Z][A-Z0-9_]*)/g) ?? []
        ).length;

        return optInCount >= wrapperCount
          ? []
          : [
              `${relative(file)} has ${wrapperCount} withSessionAuth export(s) but ${optInCount} app-session opt-in(s)`,
            ];
      });

    expect(failures).toEqual([]);
  });

  it('keeps workspace avatar mutations in the owning app route', () => {
    const route = 'apps/web/src/app/api/v1/workspaces/[wsId]/avatar/route.ts';
    expect(existsSync(resolve(repoRoot, route))).toBe(true);
    expect(
      existsSync(
        resolve(
          repoRoot,
          'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/avatar/route.ts'
        )
      )
    ).toBe(false);
    expect(readFileSync(resolve(repoRoot, route), 'utf8')).not.toContain(
      'allowAppSessionAuth'
    );
  });

  it('keeps legacy satellite-consumed route handlers on the app-session-aware auth helper', () => {
    const failures = satelliteRouteRoots
      .flatMap(walkRouteFiles)
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        const usesLegacyAuth =
          source.includes('resolveAuthenticatedSessionUser') ||
          source.includes('.auth.getUser(') ||
          source.includes('getPermissions({ wsId, request');

        return usesLegacyAuth
          ? [
              `${relative(file)} still resolves Supabase sessions directly instead of resolveSessionAuthContext(..., { allowAppSessionAuth: true })`,
            ]
          : [];
      });

    expect(failures).toEqual([]);
  });

  it('keeps CMS external project access available to app-session cookies', () => {
    const source = readFileSync(
      resolve(repoRoot, 'apps/web/src/lib/external-projects/access.ts'),
      'utf8'
    );

    expect(source).toContain('getAppSessionTokenFromRequest');
    expect(source).toContain('verifyAppSessionRequest');
  });

  it('keeps Inventory workspace APIs on the inventory app-session target by default', () => {
    const source = readFileSync(
      resolve(
        repoRoot,
        'packages/inventory-core/src/lib/inventory/commerce/auth.ts'
      ),
      'utf8'
    );
    const actorSource = readFileSync(
      resolve(repoRoot, 'packages/inventory-core/src/lib/inventory/actor.ts'),
      'utf8'
    );

    expect(source).toContain('resolveSessionAuthContext');
    expect(source).toContain(
      "targetApp: options.appSessionTargets ?? ['inventory']"
    );
    expect(source).not.toContain("targetApp: ['inventory', 'finance']");
    expect(actorSource).toContain("targetApp: 'inventory'");
    expect(actorSource).not.toContain("targetApp: ['inventory', 'finance']");
  });

  it('limits Finance app-session access to invoice product lookup routes', () => {
    const productsRoute = readFileSync(
      resolve(
        repoRoot,
        'apps/inventory/src/app/api/v1/workspaces/[wsId]/inventory/products/route.ts'
      ),
      'utf8'
    );
    const broadFinanceTargets = satelliteRouteRoots
      .flatMap(walkRouteFiles)
      .map(relative)
      .filter((file) => file.includes('/inventory/'))
      .filter(
        (file) =>
          file !==
          'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/inventory/products/route.ts'
      )
      .filter((file) =>
        readFileSync(resolve(repoRoot, file), 'utf8').includes("'finance'")
      );

    expect(productsRoute).toContain(
      "appSessionTargets: ['inventory', 'finance']"
    );
    expect(
      productsRoute.match(/appSessionTargets:\s*\['inventory', 'finance'\]/g)
    ).toHaveLength(1);
    expect(broadFinanceTargets).toEqual([]);
  });

  it('keeps workspace storage app-session targets route scoped', () => {
    const routeAuthSource = readFileSync(
      resolve(
        repoRoot,
        'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth.ts'
      ),
      'utf8'
    );
    const apiAuthSource = readFileSync(
      resolve(repoRoot, 'apps/web/src/lib/api-auth-audiences.ts'),
      'utf8'
    );
    const storageRouteFiles = [
      ...walkRouteFiles(
        'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/storage'
      ),
      ...walkRouteFiles('apps/web/src/app/api/v1/workspaces/[wsId]/storage'),
    ];
    const uploadRoutes = storageRouteFiles
      .map(relative)
      .filter((file) =>
        readFileSync(resolve(repoRoot, file), 'utf8').includes(
          'resolveWorkspaceDriveUploadAuth'
        )
      )
      .sort();
    const uploadAuthSource = readFileSync(
      resolve(
        repoRoot,
        'apps/web/src/app/api/v1/workspaces/[wsId]/storage/drive-upload-auth.ts'
      ),
      'utf8'
    );
    const financeTargetRoutes = storageRouteFiles
      .map(relative)
      .filter((file) =>
        readFileSync(resolve(repoRoot, file), 'utf8').includes(
          'FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS'
        )
      )
      .sort();
    const financeStorageAccessRoutes = storageRouteFiles
      .map(relative)
      .filter((file) =>
        readFileSync(resolve(repoRoot, file), 'utf8').includes(
          'canAccessFinanceTransactionStoragePath'
        )
      )
      .sort();

    expect(apiAuthSource).toContain(
      'pattern: /^\\/api\\/v1\\/workspaces\\/[^/]+\\/storage(?:\\/|$)/u,'
    );
    expect(routeAuthSource).toContain(
      "targetApp: options.appSessionTargets ?? 'drive'"
    );
    expect(routeAuthSource).not.toContain('ALL_SATELLITE_APP_SESSION_TARGETS');
    expect(uploadRoutes).toEqual([
      'apps/web/src/app/api/v1/workspaces/[wsId]/storage/finalize-upload/route.ts',
      'apps/web/src/app/api/v1/workspaces/[wsId]/storage/upload-url/route.ts',
    ]);
    expect(uploadAuthSource).toContain(
      'appSessionTargets: FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS'
    );
    expect(routeAuthSource).toMatch(
      /FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS = \[\s*'drive',\s*'finance',?\s*\]/u
    );
    expect(financeTargetRoutes).toEqual([
      'apps/web/src/app/api/v1/workspaces/[wsId]/storage/list/route.ts',
      'apps/web/src/app/api/v1/workspaces/[wsId]/storage/share/route.ts',
      'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/storage/object/[id]/route.ts',
      'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/storage/object/route.ts',
    ]);
    expect([...financeTargetRoutes, ...uploadRoutes].sort()).toEqual(
      financeStorageAccessRoutes
    );
  });

  it('keeps satellite local APIs limited to explicitly owned routes', () => {
    const unexpectedRoutes = satelliteAppApiRoots
      .flatMap(walkRouteFiles)
      .map(relative)
      .filter((file) => !allowedSatelliteLocalApiRoutes.has(file));

    expect(unexpectedRoutes).toEqual([]);
  });

  it('delegates satellite logout methods to the app-only host fence', () => {
    for (const file of [
      'apps/learn/src/app/api/auth/logout/route.ts',
      'apps/teach/src/app/api/auth/logout/route.ts',
      'apps/chat/src/app/api/auth/logout/route.ts',
      'apps/inventory/src/app/api/auth/logout/route.ts',
      'apps/mind/src/app/api/auth/logout/route.ts',
    ]) {
      const source = readFileSync(resolve(repoRoot, file), 'utf8');

      expect(source, file).toContain('createAppOnlyLogoutHandlers');
      for (const method of ['GET', 'OPTIONS', 'POST']) {
        expect(source, file).toContain(
          `export const ${method} = handlers.${method}`
        );
      }
    }
  });

  it('keeps satellite token verifiers on the central Web verifier path', () => {
    for (const app of registeredSatelliteApps) {
      const file = `apps/${app}/src/app/api/auth/verify-app-token/route.ts`;
      const source = readFileSync(resolve(repoRoot, file), 'utf8');

      expect(source, file).toMatch(/import \{ (?:TTR_URL|WEB_APP_URL) \}/u);
      expect(source, file).toMatch(
        /verificationBaseUrl:\s*(?:TTR_URL|WEB_APP_URL)/u
      );
    }
  });

  it('keeps registered satellite apps on local token refresh and proxy handoff wiring', () => {
    for (const app of registeredSatelliteApps) {
      const refreshFile = `apps/${app}/src/app/api/auth/refresh-app-session/route.ts`;
      const refreshSource = readFileSync(
        resolve(repoRoot, refreshFile),
        'utf8'
      );
      const proxyFile = `apps/${app}/src/proxy.ts`;
      const proxySource = readFileSync(resolve(repoRoot, proxyFile), 'utf8');

      expect(refreshSource, refreshFile).toContain('createRefreshPOST');
      expect(refreshSource, refreshFile).toMatch(
        /verificationBaseUrl:\s*(?:TTR_URL|WEB_APP_URL)/u
      );
      expect(proxySource, proxyFile).toContain('refreshAppSessionForRequest');

      if (pageRedirectOnlySatelliteApps.has(app)) {
        expect(proxySource, proxyFile).not.toContain(
          'consumeVerifyTokenRequest'
        );
        expect(proxySource, proxyFile).toContain('return miraRedirect(req)');
        expect(proxySource, proxyFile).toMatch(
          /NextResponse\.redirect\(\s*target,\s*308\s*\)/u
        );
      } else {
        expect(proxySource, proxyFile).toContain('consumeVerifyTokenRequest');
      }
    }
  });

  it('keeps coordinated-cookie apps refreshing missing Web sessions locally', () => {
    for (const app of coordinatedCookieApps) {
      const proxyFile = `apps/${app}/src/proxy.ts`;
      const proxySource = readFileSync(resolve(repoRoot, proxyFile), 'utf8');

      expect(proxySource, proxyFile).toContain('requireWebAppSession: true');
    }
  });

  it('keeps registered satellite apps on Supabase-first auth', () => {
    for (const app of supabaseFirstCookieApps) {
      const proxyFile = `apps/${app}/src/proxy.ts`;
      const proxySource = readFileSync(resolve(repoRoot, proxyFile), 'utf8');

      if (apexMountedSessionApps.has(app)) {
        // The apex mount uses the strict shared session; every other request,
        // including the subdomain, stays Supabase-first.
        expect(proxySource, proxyFile).toMatch(
          /isMounted\(request\)\s*\?\s*["']supabase-only["']\s*:\s*["']supabase-first["']/u
        );
        continue;
      }
      expect(proxySource, proxyFile).toMatch(
        /sessionMode:\s*["']supabase-first["']/u
      );
    }
  });

  it('keeps Learn and Teach local auth routes covered by the generic API proxy guard', () => {
    for (const { app, proxyFile, testFile } of [
      {
        app: 'learn',
        proxyFile: 'apps/learn/src/proxy.ts',
        testFile: 'apps/learn/src/proxy.test.ts',
      },
      {
        app: 'teach',
        proxyFile: 'apps/teach/src/proxy.ts',
        testFile: 'apps/teach/src/proxy.test.ts',
      },
    ]) {
      const proxySource = readFileSync(resolve(repoRoot, proxyFile), 'utf8');
      const testSource = readFileSync(resolve(repoRoot, testFile), 'utf8');

      expect(proxySource, proxyFile).toContain('guardApiProxyRequest');
      expect(proxySource, proxyFile).toContain('refreshAppSessionForRequest');
      expect(proxySource, proxyFile).toMatch(
        new RegExp(`prefixBase:\\s*["']proxy:${app}:api["']`, 'u')
      );
      expect(proxySource, proxyFile).not.toContain('LOCAL_AUTH_API_PATHS');
      expect(testSource, testFile).toMatch(/["']\/api\/auth\/logout["']/u);
      expect(testSource, testFile).toMatch(
        /["']\/api\/auth\/refresh-app-session["']/u
      );
      expect(testSource, testFile).toMatch(
        /["']\/api\/auth\/verify-app-token["']/u
      );
    }
  });

  it('keeps education dashboard entry pages from redirect-looping authenticated users', () => {
    for (const [file, bootstrap] of [
      [
        'apps/learn/src/app/[locale]/dashboard/page.tsx',
        'getLearnRenderBootstrap',
      ],
      ['apps/teach/src/app/[locale]/dashboard/page.tsx', 'getTulearnBootstrap'],
    ] as const) {
      const source = readFileSync(resolve(repoRoot, file), 'utf8');
      const sessionIndex = source.indexOf('getSatelliteAppSession(');
      const loginRedirectIndex = source.search(
        /href:\s*['"]\/login\?next=\/dashboard['"]/u
      );
      const bootstrapIndex = source.indexOf(`${bootstrap}(`);

      expect(source, file).toContain('getSatelliteAppSession');
      expect(sessionIndex, file).toBeGreaterThanOrEqual(0);
      expect(loginRedirectIndex, file).toBeGreaterThanOrEqual(0);
      expect(loginRedirectIndex, file).toBeGreaterThan(sessionIndex);
      expect(bootstrapIndex, file).toBeGreaterThan(loginRedirectIndex);
      expect(source, file).toMatch(
        /return <No(?:Workspace|TeachWorkspace)State/u
      );
    }
  });

  it('keeps Learn and Teach stale local app-session cookies on the platform-login recovery path', () => {
    for (const file of [
      'apps/learn/src/proxy.ts',
      'apps/teach/src/proxy.ts',
      'apps/learn/src/app/[locale]/(auth)/login/page.tsx',
      'apps/teach/src/app/[locale]/login/page.tsx',
    ]) {
      const source = readFileSync(resolve(repoRoot, file), 'utf8');

      expect(source, file).toContain('hasWebAppSessionTokenFromRequest');
    }
  });
});

describe('Lettin notebook-copy route audience boundary', () => {
  it('isolates Lettin sessions from broad Drive storage routes', () => {
    const shared = readFileSync(
      resolve(
        repoRoot,
        'apps/web/src/app/api/v1/workspaces/[wsId]/lettin/drive-copy/shared.ts'
      ),
      'utf8'
    );
    expect(shared).toContain("targetApp: 'lettin'");
    expect(shared).toContain("appSessionTargets: 'lettin'");
    expect(shared).toContain("withoutPermission('manage_drive')");
    const generic = readFileSync(
      resolve(
        repoRoot,
        'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth.ts'
      ),
      'utf8'
    );
    const targets = generic
      .split('FINANCE_TRANSACTION_STORAGE_APP_SESSION_TARGETS = [')[1]!
      .split(']')[0]!;
    expect(targets).toContain("'drive'");
    expect(targets).toContain("'finance'");
    expect(targets).not.toContain("'lettin'");
  });
});

// The Workers that already serve production traffic and are republished from
// their own sealed production-SHA artifacts by serving-workers.mjs.

const SHA = /^[0-9a-f]{40}$/;

const nativeRestore = (app, { profile = true, env = {} } = {}) => ({
  script: `scripts/ci/${app}-native-artifact.py`,
  profile,
  env: (sha) => ({ [`${app.toUpperCase()}_SOURCE_SHA`]: sha, ...env }),
});

export const SERVING_WORKERS = {
  roadmap: {
    worker: 'tuturuuu-roadmap',
    artifact: (sha) => `roadmap-worker-${sha}`,
    archive: 'roadmap-worker.tar.gz',
    restore: 'roadmap',
    origins: ['https://tuturuuu.com/roadmap'],
    probes: ['', '/vi', '/workshops/edufest-2026'],
    // Proves global_fetch_strictly_public routes same-zone fetches through
    // Cloudflare Workers Routes on the 0% staged candidate before promoting.
    candidateProbes: [
      {
        path: '/api/stack/probe-canary',
        expectStatus: 200,
        expectJson: { platform: 'workers' },
      },
    ],
  },
  learn: {
    worker: 'tuturuuu-learn',
    artifact: (sha) => `learn-cutover-production-${sha}`,
    archive: 'learn-production-artifact.tar.gz',
    restore: nativeRestore('learn', {
      env: { CUTOVER_ARTIFACT_PROFILE: 'production' },
    }),
    origins: ['https://learn.tuturuuu.com', 'https://tuturuuu.com/learn'],
    probes: ['', '/login'],
  },
  teach: {
    worker: 'tuturuuu-teach',
    artifact: (sha) => `teach-cutover-production-${sha}`,
    archive: 'teach-production-artifact.tar.gz',
    restore: nativeRestore('teach', {
      env: { CUTOVER_ARTIFACT_PROFILE: 'production' },
    }),
    origins: ['https://teach.tuturuuu.com', 'https://tuturuuu.com/teach'],
    probes: ['', '/login'],
  },
  nova: {
    worker: 'tuturuuu-nova',
    artifact: (sha) => `nova-cutover-production-${sha}`,
    archive: 'nova-production-artifact.tar.gz',
    restore: nativeRestore('nova', {
      env: { VITE_NOVA_NATIVE_PROFILE: 'production' },
    }),
    origins: ['https://tuturuuu.com/nova'],
    probes: ['', '/login'],
  },
  tools: {
    worker: 'tuturuuu-tools',
    artifact: (sha) => `tools-cutover-${sha}`,
    archive: 'tools-cutover.tar.gz',
    restore: nativeRestore('tools', {
      profile: false,
      env: { VITE_TOOLS_NATIVE_PROFILE: 'production' },
    }),
    origins: ['https://tools.tuturuuu.com', 'https://tuturuuu.com/tools'],
    probes: [''],
  },
  lms: {
    worker: 'tuturuuu-lms',
    artifact: (sha) => `lms-worker-${sha}`,
    archive: 'lms-native-artifact.tar.gz',
    restore: nativeRestore('lms', { profile: false }),
    origins: ['https://tuturuuu.com/lms'],
    probes: ['', '/login'],
    // The LMS Worker answers page requests on /lms with a 302 to the
    // products page (apps/lms/cloudflare/routing.ts) while the serving
    // version still renders it. Remove this entry once the serving version
    // redirects too; /login stays compared with the serving version.
    expectedProbes: {
      '': {
        fromStatus: 200,
        status: 302,
        location: 'https://tuturuuu.com/products/lms',
      },
    },
  },
  // apps/admin builds the tuturuuu-infrastructure Worker, served at
  // tuturuuu.com/admin.
  admin: {
    worker: 'tuturuuu-infrastructure',
    artifact: (sha) => `infrastructure-cutover-production-${sha}`,
    archive: 'infrastructure-production-artifact.tar.gz',
    restore: nativeRestore('infrastructure'),
    origins: ['https://tuturuuu.com/admin'],
    probes: ['', '/login'],
    // The serving build answers /api/build-info only to signed-in users.
    // The switchboard entry that builds this app; it holds publication too.
    buildWorkflow: 'infrastructure-cloudflare.yaml',
    mainOnlyBuild: true,
    releaseTagScope: 'admin',
    unreadableLiveBaseline: {
      versionId: 'ca9781f2-f872-40e6-8706-9fa2330fd340',
      commit: '7254b8d502c2bdb026623537a12508eb5595a23a',
      reason:
        'tuturuuu-infrastructure deployment 92019a43-10b7-43f7-8bb5-3015ae824558 (7254b8d502) serves build-info only to signed-in users',
    },
  },
  // Probed on its subdomain: the tuturuuu.com/ai mount answers its signed-out
  // root with a different login redirect than the serving build.
  ai: {
    worker: 'tuturuuu-ai',
    artifact: (sha) => `ai-cutover-production-${sha}`,
    archive: 'ai-native.tar.gz',
    restore: nativeRestore('ai', {
      profile: false,
      env: { VITE_AI_NATIVE_PROFILE: 'production' },
    }),
    origins: ['https://ai.tuturuuu.com'],
    probes: [''],
  },
  git: {
    worker: 'tuturuuu-git',
    artifact: (sha) => `git-cutover-production-${sha}`,
    archive: 'git-production-artifact.tar.gz',
    restore: nativeRestore('git', {
      profile: false,
      env: { VITE_GIT_NATIVE_PROFILE: 'production' },
    }),
    origins: ['https://git.tuturuuu.com', 'https://tuturuuu.com/git'],
    mainOnlyBuild: true,
    releaseTagScope: 'git',
    probes: [''],
  },
  contacts: {
    worker: 'tuturuuu-contacts',
    artifact: (sha) => `contacts-native-${sha}`,
    archive: 'native.tar.gz',
    restore: nativeRestore('contacts', { profile: false }),
    origins: ['https://tuturuuu.com/contacts'],
    probes: [''],
    // The serving build answers /api/build-info only to signed-in users.
    unreadableLiveBaseline: {
      versionId: '19235a06-3200-4fda-8cb7-8b34ed56a5fd',
      commit: 'f89fb21003f381a99d43d9a6a0d66382961d6ff7',
      reason:
        'tuturuuu-contacts deployment cc4c30e8-c3e1-4062-9cb9-ee4bb4aa1488 serves build-info only to signed-in users',
    },
  },
  track: {
    worker: 'tuturuuu-track',
    artifact: (sha) => `track-native-${sha}-production`,
    archive: 'native.tar.gz',
    restore: nativeRestore('track', {
      profile: false,
      env: { VITE_TRACK_NATIVE_PROFILE: 'production' },
    }),
    origins: ['https://track.tuturuuu.com'],
    probes: [''],
  },
  wiki: {
    worker: 'tuturuuu-wiki',
    artifact: (sha) => `wiki-native-${sha}-production`,
    archive: 'native.tar.gz',
    restore: nativeRestore('wiki', {
      profile: false,
      env: { VITE_WIKI_NATIVE_PROFILE: 'production' },
    }),
    origins: ['https://tuturuuu.com/wiki'],
    probes: [''],
  },
  // Published only while the gateway serves its mount (liveMountHeld). No
  // baseline override: an unreadable live build refuses publication.
  research: {
    worker: 'tuturuuu-research',
    artifact: (sha) => `research-worker-${sha}`,
    archive: 'research-native-artifact.tar.gz',
    restore: nativeRestore('research', { profile: false }),
    origins: ['https://tuturuuu.com/research'],
    probes: [''],
    liveMountGate: '/research',
  },
};

export function appConfig(app) {
  if (!Object.hasOwn(SERVING_WORKERS, app))
    throw new Error(`Not a serving worker: ${app}`);
  return SERVING_WORKERS[app];
}

/**
 * The policy hold for one serving app: its own production workflow name, plus
 * the switchboard entry of the workflow that builds it when that differs
 * (its `buildWorkflow`). An app whose build seals
 * on main may also seal a scope-matched tag through release-tag-trust.
 */
export function servingPublicationHold(
  app,
  { productionPublicationHold, switchboardHold },
  { ref, source, config = SERVING_WORKERS[app] } = {}
) {
  const releaseTag =
    config?.releaseTagScope === app &&
    typeof source === 'string' &&
    SHA.test(source) &&
    ref === 'refs/tags/release/' + app + '/' + source.slice(0, 12);
  return (
    productionPublicationHold(`${app}-cloudflare.yaml`) ??
    (config?.buildWorkflow
      ? switchboardHold(config.buildWorkflow)
      : undefined) ??
    (config?.mainOnlyBuild && ref !== 'refs/heads/main' && !releaseTag
      ? `held: ${app} seals its production artifact only on main`
      : undefined)
  );
}

/**
 * The plan hold for an app with a `liveMountGate`: it stays held until its
 * live build-info (`info`, the plan's probe of `${origins[0]}/api/build-info`)
 * answers HTTP 200 with JSON naming this app and a 40-hex commit. A missing,
 * failed, non-JSON or ambiguous answer keeps it held.
 */
export function liveMountHeld(app, info, config = SERVING_WORKERS[app]) {
  const gate = config?.liveMountGate;
  if (!gate) return undefined;
  const held = `held: ${app} waits for the live ${gate} mount`;
  if (info?.status !== 200) return held;
  let body;
  try {
    body = JSON.parse(info.body);
  } catch {
    return held;
  }
  const commit = body?.commitHash ?? body?.commit;
  if (body?.appName !== app) return held;
  return typeof commit === 'string' && SHA.test(commit) ? undefined : held;
}

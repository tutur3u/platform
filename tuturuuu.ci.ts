import type { ProductionPublicationPolicy } from './scripts/ci/production-publication-policy.ts';
import type { ProductionPublicationExemption } from './scripts/ci/production-publication-coverage.ts';
import type { ProductionServingTopology } from './scripts/ci/production-serving-topology.ts';

export const ci = {
  'roadmap-cloudflare.yaml': true,
  'mastermind-cloudflare.yaml': true,
  'contacts-start-candidate.yaml': true,
  'sso-persistence-contract.yaml': true,
  'employee-schema-contract.yaml': true,
  'actions-storage-report.yaml': true,
  'oxc-check.yaml': true,
  'calendar-generation-contract.yaml': true,
  'periodic-report-delivery-contract.yaml': true,
  'security-egress-contract.yaml': true,
  'creator-identity-contract.yaml': true,
  'task-board-database-contract.yaml': true,
  'fee-lock-database-contract.yaml': true,
  'external-project-page-versions-contract.yaml': true,
  'connected-mail-accounts-contract.yaml': true,
  'public-schema-guard.yaml': true,
  'mail-profile-runtime-contract.yaml': true,
  'check-and-bump-versions.yaml': true,
  'check-docs-links.yml': true,
  'check-migration-timestamps.yml': true,
  'check-migrations.yml': true,
  'programming-database-contract.yaml': true,
  'time-tracker-control-contract.yaml': true,
  'topic-delivery-foundation-contract.yaml': true,
  'tutoring-teacher-hours-contract.yaml': true,
  'external-project-storage-analytics-contract.yaml': true,
  'tutoring-absence-credit-contract.yaml': true,
  'report-review-receipts-contract.yaml': true,
  'workspace-permission-scope-contract.yaml': true,
  'workspace-resource-grants-contract.yaml': true,
  'programming-app-builds.yaml': true,
  'app-builds-affected.yaml': true,
  'mail-calendar-tasks-builds.yaml': true,
  'playground-runtime-acceptance.yaml': true,
  'codecov.yaml': true,
  'apps-cloudflare.yaml': true,
  'shortener-cloudflare.yaml': true,
  'calendar-cloudflare.yaml': true,
  'mail-cloudflare.yaml': true,
  'wave1-native-app.yaml': true,
  'native-start-app.yaml': true,
  'wave1-native-publish.yaml': true,
  'wave1-native-production.yaml': true,
  'colab-cloudflare.yaml': true,
  'coordination-cloudflare.yaml': true,
  'ops-hub-cloudflare.yaml': true,
  'turbo-cache-cloudflare.yaml': true,
  'deploy-coordinator-cloudflare.yaml': true,
  'api-cloudflare.yaml': true,
  'status-api-cloudflare.yaml': true,
  'worlds-cloudflare.yaml': true,
  'gateway-cloudflare.yaml': true,
  'codex-plugin.yaml': true,
  'discord-python-ci.yml': true,
  'docker-setup-check.yaml': false,
  'docs-seo-check.yaml': true,
  'rust-verify.yml': false,
  // TanStack Start and Rust migration work is paused. Keep its combined CI and
  // Cloudflare deployment workflow disabled until active maintenance resumes.
  'rust-backend.yml': false,
  'tanstack-route-manifest.yaml': false,
  'i18n-check.yaml': true,
  'inventory-offline-contract.yaml': true,
  'required-account-mfa-contract.yaml': true,
  'lettin-cloudflare.yaml': true,
  'meet-cloudflare.yaml': true,
  'parley-cloudflare.yaml': true,
  'parley-offline-diagnostic.yaml': true,
  'mobile.yaml': true,
  'mobile-internal.yaml': true,
  'mobile-golden-refresh.yaml': false,
  'mobile-e2e-framework-report-only.yaml': false,
  'mobile-store-release-trigger.yaml': false,
  'release-ai-package.yaml': true,
  'release-apis-package.yaml': true,
  'release-devbox-package.yaml': true,
  'release-google-package.yaml': true,
  'release-hooks-package.yaml': true,
  'release-icons-package.yaml': true,
  'release-internal-api-package.yaml': true,
  'release-sdk-package.yaml': true,
  'release-supabase-package.yaml': true,
  'release-please.yaml': true,
  'release-realtime-package.yaml': true,
  'release-cloudflare-package.yaml': true,
  'release-types-package.yaml': true,
  'release-typescript-config-package.yaml': true,
  'release-ui-package.yaml': true,
  'release-utils-package.yaml': true,
  'sdk-version-bump.yaml': true,
  'sdk-package-qualification.yaml': true,
  'supabase-production.yaml': true,
  'supabase-staging.yaml': true,
  'supabase-staging-list.yaml': true,
  'supabase-backup-export.yaml': true,
  'turbo-unit-tests.yaml': true,
  'type-check.yaml': true,
  'finance-cloudflare.yaml': true,
  'tasks-cloudflare.yaml': true,
  'vercel-production.yaml': true,
  'mobile-build-ios.yaml': true,
  'mobile-build-android.yaml': true,
  'mobile-build-windows.yaml': false,
  'mobile-build-macos.yaml': false,
  'mobile-deploy-stores.yaml': false,
  'easy-parent-app-build.yaml': true,
  'mobile-testflight-review-queue.yaml': false,
  'desktop-beta.yaml': false,
  'desktop-store-draft.yaml': false,
  'mobile-build-linux.yaml': false,
  'track-cloudflare.yaml': true,
  'cms-cloudflare.yaml': true,
  'storefront-cloudflare.yaml': true,
  'ai-cloudflare.yaml': true,
  'forms-cloudflare.yaml': true,
  'web-start-candidate.yaml': true,
  'web-opennext.yaml': true,
  'nova-cloudflare.yaml': true,
  'inventory-cloudflare.yaml': true,
  'tools-cloudflare.yaml': true,
  'pay-cloudflare.yaml': true,
  'playground-cloudflare.yaml': true,
  'git-cloudflare.yaml': true,
  'external-cloudflare.yaml': true,
  'rewise-cloudflare.yaml': true,
  'hive-cloudflare.yaml': true,
  'chat-cloudflare.yaml': true,
  'learn-cloudflare.yaml': true,
  'lms-cloudflare.yaml': true,
  'research-cloudflare.yaml': true,
  'infrastructure-cloudflare.yaml': true,
  'mind-cloudflare.yaml': true,
  'teach-cloudflare.yaml': true,
  'marketing-cloudflare.yaml': true,
  'workspace-cloudflare.yaml': true,
  'contacts-cloudflare.yaml': true,
  'whiteboards-cloudflare.yaml': true,
  'wiki-cloudflare.yaml': true,
  'docs-app-cloudflare.yaml': true,
  'slides-cloudflare.yaml': true,
  'sheets-cloudflare.yaml': true,
};

// Production planner deny-list, keyed by app id. A listed app resolves
// shouldRun false on push and on workflow_dispatch, whatever the marker or
// affected paths say. Delete one line to re-admit that app. Web (platform)
// is absent: D227 one-slot waiver. These entries do not flip the workflow
// switchboard above, so non-production CI selection stays as it is.
export const productionAppExclusions: Record<string, string> = {
  lettin: 'held: Lettin excluded until the R2 timeout fix is tested',
  parley: 'held: Parley excluded until the R2 timeout fix is tested',
  colab: 'held: Colab stays with its dedicated owner',
  mind: 'held: Mind consolidated into Worlds (/worlds/mind); its Worker holds no coordination slot',
  hive: 'held: Hive consolidated into Worlds (/worlds/labs); its Worker holds no coordination slot',
};

// Publication only: native build and original/restored acceptance remain enabled.
// Admit each app only in an explicitly reviewed wave cutover PR.
export const productionPublicationPolicy = {
  // Already serving through the apex gateway: serving-workers-production.yaml
  // republishes these from their sealed production-SHA builds.
  lms: {
    state: 'admitted',
    reason:
      'LMS serves tuturuuu.com/lms; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  wiki: {
    state: 'admitted',
    reason:
      'Wiki serves tuturuuu.com/wiki; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  // The serving publisher holds Research until the gateway serves /research
  // live (liveMountGate in scripts/ci/serving-workers-apps.mjs).
  research: {
    state: 'admitted',
    reason:
      'Research mounts at tuturuuu.com/research; serving-worker republication is held by liveMountGate until the gateway serves /research live, with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  roadmap: {
    state: 'admitted',
    reason:
      'Roadmap serves tuturuuu.com/roadmap; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  learn: {
    state: 'admitted',
    reason:
      'Learn serves learn.tuturuuu.com and tuturuuu.com/learn; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  teach: {
    state: 'admitted',
    reason:
      'Teach serves teach.tuturuuu.com and tuturuuu.com/teach; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  tools: {
    state: 'admitted',
    reason:
      'Tools serves tools.tuturuuu.com and tuturuuu.com/tools; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  chat: {
    state: 'admitted',
    reason:
      'Existing native Worker; hosted manual publication retains serving topology',
    surfaces: ['frontend'],
  },
  cms: {
    state: 'admitted',
    reason:
      'Existing native Worker; hosted manual publication retains serving topology',
    surfaces: ['frontend'],
  },
  // The satellite publisher's strict binding check needs the live tenant
  // configuration (CMS_SITES, CMS_DELIVERY_ORIGIN, CMS_HTML_CACHE_GENERATION,
  // CMS_PURGE_TOKENS) bound as inherited secrets before admission.
  'cms-renderer': {
    state: 'held',
    reason:
      'held: CMS renderer satellite publication waits for its live binding inventory and release environment',
  },
  pay: {
    state: 'admitted',
    reason:
      'Existing native Worker; hosted manual publication retains serving topology',
    surfaces: ['frontend'],
  },
  forms: {
    state: 'admitted',
    reason:
      'Forms native Start route-free upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  inventory: {
    state: 'admitted',
    reason:
      'Inventory native Start route-free upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  nova: {
    state: 'admitted',
    reason:
      'Nova native Start route-free upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  mind: {
    state: 'held',
    reason:
      'held: Mind consolidated into Worlds (/worlds/mind); its Worker holds no coordination slot',
  },
  finance: {
    state: 'admitted',
    reason:
      'Finance native Start route-free upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  mastermind: {
    state: 'admitted',
    reason:
      'Mastermind sealed artifact to tuturuuu-mastermind for mastermind.tuturuuu.com only, behind Access, with one-step version rollback',
    surfaces: ['frontend'],
  },
  meet: {
    state: 'admitted',
    reason:
      'Meet releases admitted; transcription released to paid and staff hosts under MEET_AI_RELEASE, with consent closed on every Stop',
    surfaces: ['frontend', 'realtime-do'],
  },
  calendar: {
    state: 'admitted',
    reason:
      'Calendar native root cutover with private smoke and rehearsed route rollback',
    surfaces: ['frontend'],
  },
  mail: {
    state: 'admitted',
    reason:
      'Mail native cutover with route-free upload, private smoke and Vercel alias rollback',
    surfaces: ['frontend'],
  },
  apps: {
    state: 'admitted',
    reason:
      'Apps native cutover with route-free upload, private smoke and Vercel alias rollback',
    surfaces: ['frontend'],
  },
  // apps/admin builds the tuturuuu-infrastructure Worker.
  admin: {
    state: 'admitted',
    reason:
      'Admin serves tuturuuu.com/admin from tuturuuu-infrastructure; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  // AI: serving-worker republication from exact main SHAs.
  ai: {
    state: 'admitted',
    reason:
      'AI serves ai.tuturuuu.com and tuturuuu.com/ai; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  // Hosted satellite publisher: exact-SHA main dispatch with smoke and pinned
  // Worker-version rollback.
  workspace: {
    state: 'admitted',
    reason:
      'Workspace native Start upload with smoke and pinned Worker-version rollback',
    surfaces: ['frontend'],
  },
  marketing: {
    state: 'admitted',
    reason:
      'Marketing native Start upload with smoke and pinned Worker-version rollback',
    surfaces: ['frontend'],
  },
  // Admission opens the manual route-free upload of the sealed artifact; a
  // release owner attaches the host after private smoke.
  git: {
    state: 'admitted',
    reason:
      'git native root cutover: manual route-free deploy of the sealed artifact, private smoke, one-step route rollback',
    surfaces: ['frontend'],
  },
  // Admission opens satellite-workers-production.yaml publication of the sealed
  // artifact; ttr.gg is served by the tuturuuu-shortener Worker via zone routes.
  shortener: {
    state: 'admitted',
    reason:
      'shortener native Start Worker on ttr.gg via satellite-workers-production with 0% smoke and one-step Worker version rollback',
    surfaces: ['frontend'],
  },
  rewise: {
    state: 'admitted',
    reason:
      'rewise native Start Worker on rewise.tuturuuu.com (Mira 308 redirect) via satellite-workers-production with 0% smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  storefront: {
    state: 'admitted',
    reason:
      'storefront native Start Worker via satellite-workers-production with 0% smoke and one-step Worker version rollback',
    surfaces: ['frontend'],
  },
  contacts: {
    state: 'admitted',
    reason:
      'Contacts serves tuturuuu.com/contacts; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  track: {
    state: 'admitted',
    reason:
      'Track serves track.tuturuuu.com; serving-worker republication with 0% smoke and one-step version rollback',
    surfaces: ['frontend'],
  },
  // drive.tuturuuu.com moves onto tuturuuu-apex-redirect passthrough before
  // manual wave1-native-production.yaml cutover dispatch.
  drive: {
    state: 'admitted',
    reason:
      'drive native cutover: route-free sealed artifact, private smoke, one-step version rollback',
    surfaces: ['frontend'],
  },
  // New app with no legacy host: a reviewed cutover change admits the first
  // route-free upload of the sealed artifact.
  whiteboards: { state: 'held', reason: 'held for wave-1 cutover' },
  'docs-app': {
    state: 'admitted',
    reason:
      'Docs native Start apex-mounted upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  // Publishes only once the gateway serves /external: until then the
  // satellite publisher has no verification origin and refuses.
  external: {
    state: 'admitted',
    reason:
      'External native Start apex-mounted upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  // Publishes only once the gateway serves /playground: until then the
  // satellite publisher has no verification origin and refuses.
  playground: {
    state: 'admitted',
    reason:
      'Playground native Start apex-mounted upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  slides: {
    state: 'admitted',
    reason:
      'Slides native Start apex-mounted upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
  sheets: {
    state: 'admitted',
    reason:
      'Sheets native Start apex-mounted upload with smoke and pinned rollback',
    surfaces: ['frontend'],
  },
} satisfies ProductionPublicationPolicy;

// Custom Domains and zone routes that already serve an admitted wave-1
// Worker. wave1-native-production.mjs refuses an upload unless the Worker's
// observed topology equals this record, before and after the upload, so the
// upload activates the new version behind the unchanged hostnames and its
// receipt records the previous deployment for one-step rollback. An app
// without a record must stay route-free. Change a record only in a reviewed
// release-owner PR.
export const productionServingTopology = {
  // The staged publisher smokes a new version at 0% through the version
  // override header before any traffic moves, so a version behind this
  // Custom Domain serves only after its private smoke passes.
  calendar: {
    reason:
      'calendar.tuturuuu.com is a Custom Domain on tuturuuu-calendar; staged releases smoke at 0% before switching',
    customDomains: ['calendar.tuturuuu.com'],
    routes: [],
  },
  apps: {
    reason:
      'apps.tuturuuu.com/* is a zone route on tuturuuu-apps with no Custom Domains; staged releases smoke at 0% before switching',
    customDomains: [],
    routes: ['apps.tuturuuu.com/*'],
  },
  // After the legacy host moves, finance.tuturuuu.com/* and the Custom
  // Domain both serve tuturuuu-apex-redirect, which forwards machine paths to
  // tuturuuu-finance through APP_FINANCE; the Worker itself is route-free.
  finance: {
    reason:
      'finance.tuturuuu.com/* is a zone route on tuturuuu-finance with no Custom Domains on this Worker, or this Worker is route-free and the legacy host is on tuturuuu-apex-redirect; staged releases smoke at 0% before switching',
    customDomains: [],
    routes: ['finance.tuturuuu.com/*'],
    legacyRedirect: {
      worker: 'tuturuuu-apex-redirect',
      customDomains: ['finance.tuturuuu.com'],
      routes: ['finance.tuturuuu.com/*'],
    },
  },
  tools: {
    reason:
      'tools.tuturuuu.com/* is a zone route on tuturuuu-tools with no Custom Domains; serving-worker releases smoke at 0% before switching',
    customDomains: [],
    routes: ['tools.tuturuuu.com/*'],
  },
} satisfies ProductionServingTopology;

// Every active production app has an automatic route (main-dispatch through
// the enabled main-follow driver, or serving-workers-production.yaml) or is
// listed here. The coverage check counts a record as holding the app from
// every automatic route. At runtime the --automatic publication policy check
// reads records, and the main-follow driver reads them through it at
// selection, plan, enqueue and dispatch (checkAutomaticPublicationHold);
// serving-workers-production.yaml does not. The app's reviewed manual path
// stays available.
// production-publication-coverage.test.mjs fails when an app without an
// automatic route has no record, or a record is unowned, undated or
// malformed. The check never depends on the current date. Remove a record in
// the change that wires the app into a publisher.
// Publishes only by an operator main release dispatch of its workflow until
// the main-follow driver is enabled.
const untilMainFollow = (workflow: string): ProductionPublicationExemption => ({
  reason: `Publishes by operator main release dispatch of ${workflow} until the main-follow driver is enabled (IRI-949)`,
  owner: 'vhpx',
  approvedOn: '2026-12-16',
  source: 'none',
});

// Publishes only by an operator main release dispatch of its workflow under
// coordinator enforcement; the main-follow driver does not release it.
const untilMainFollowReleases = (
  workflow: string
): ProductionPublicationExemption => ({
  reason: `Publishes by operator main release dispatch of ${workflow} under coordinator enforcement until the main-follow driver releases it (IRI-949)`,
  owner: 'vhpx',
  approvedOn: '2026-12-16',
  source: 'none',
});

export const productionPublicationExemptions = {
  worlds: {
    reason:
      'Publishes only from an exact-main release dispatch of worlds-cloudflare.yaml; no automatic planner route',
    owner: 'vhpx',
    approvedOn: '2026-11-29',
    source: 'none',
  },
  lettin: {
    reason: 'Excluded until the R2 timeout fix is tested',
    owner: 'vhpx',
    approvedOn: '2026-11-16',
    source: 'f09bf9045f',
  },
  parley: {
    reason: 'Excluded until the R2 timeout fix is tested',
    owner: 'vhpx',
    approvedOn: '2026-11-16',
    source: 'f09bf9045f',
  },
  colab: {
    reason: 'Colab stays with its dedicated owner',
    owner: 'vhpx',
    approvedOn: '2026-11-16',
    source: 'f09bf9045f',
  },
  mind: {
    reason:
      'Mind consolidated into Worlds (/worlds/mind); its Worker holds no coordination slot',
    owner: 'vhpx',
    approvedOn: '2026-11-16',
    source: 'f09bf9045f',
  },
  hive: {
    reason:
      'Hive consolidated into Worlds (/worlds/labs); its Worker holds no coordination slot',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  drive: {
    reason:
      'Held until the hostname moves off tuturuuu-drive; manual wave1-native-production.yaml dispatch only',
    owner: 'vhpx',
    approvedOn: '2026-11-23',
    source: '5de7c0df7c',
  },
  // These records hold the apps from the main-follow driver, so each keeps
  // its operator dispatch; remove a record in the change that hands its app
  // to the driver (IRI-949).
  apps: untilMainFollow('wave1-native-production.yaml'),
  mail: untilMainFollow('wave1-native-production.yaml'),
  tasks: untilMainFollow('tasks-cloudflare.yaml'),
  mastermind: untilMainFollow('mastermind-cloudflare.yaml'),
  // The main-follow driver does not release these; remove each record in the
  // change that makes the enabled driver release its app.
  coordination: untilMainFollowReleases('coordination-cloudflare.yaml'),
  'cron-control': untilMainFollowReleases('cron-control-cloudflare.yaml'),
  'devbox-control': untilMainFollowReleases('devbox-control-cloudflare.yaml'),
  meet: {
    reason:
      'Publishes by operator main release dispatch; main-follow has no catalog entry, coordinator target or environment tag policy for it (IRI-958)',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  // Self-publication names the deployment and version it replaces, which no
  // automatic dispatch supplies, so this record is permanent.
  'deploy-coordinator': {
    reason:
      'Publishes itself only by operator main release dispatch with previous_deployment_id and previous_version_id',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  // Admitted, but its first staged release behind calendar.tuturuuu.com runs
  // by manual wave1-native-production.yaml dispatch. Remove this record once
  // that release is smoked and serving and the main-follow driver is enabled.
  calendar: {
    reason:
      'First staged release behind calendar.tuturuuu.com runs by manual dispatch before automatic publication',
    owner: 'vhpx',
    approvedOn: '2026-11-25',
    source: 'none',
  },
  'cms-renderer': {
    reason:
      'Held under cms-renderer-publish-held: tenant-domain target, not on tuturuuu.com; published only by satellite-workers-production.yaml once admitted',
    owner: 'vhpx',
    approvedOn: '2026-12-19',
    source: 'none',
  },
  whiteboards: {
    reason:
      'Held for its wave-1 cutover; no planner job calls whiteboards-cloudflare.yaml',
    owner: 'vhpx',
    approvedOn: '2026-11-25',
    source: '600e795ff0',
  },
  // Remove each record in the change that hands its app to the driver.
  forms: {
    reason:
      'Held until the app owner has read the unreleased changes; decide by 2027-01-05',
    owner: 'vhpx',
    approvedOn: '2026-12-30',
    source: 'none',
  },
  workspace: {
    reason:
      'Held until the app owner has read the unreleased changes; decide by 2027-01-05',
    owner: 'vhpx',
    approvedOn: '2026-12-30',
    source: 'none',
  },
  chat: {
    reason:
      'Held until the app owner has read the unreleased changes; decide by 2027-01-05',
    owner: 'vhpx',
    approvedOn: '2026-12-30',
    source: 'none',
  },
  nova: {
    reason:
      'Held until the app owner has read the unreleased changes; decide by 2027-01-01',
    owner: 'vhpx',
    approvedOn: '2026-12-30',
    source: 'none',
  },
  'docs-app': {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  slides: {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  sheets: {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  // The apps below are admitted or selected but have no automatic production
  // publisher yet.
  git: {
    reason:
      'Planner target without a planner job; serving-workers-production.yaml publishes it from exact main dispatches',
    owner: 'vhpx',
    approvedOn: '2026-11-25',
    source: 'none',
  },
  external: {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-11-25',
    source: 'none',
  },
  playground: {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-17',
    source: 'none',
  },
  finance: {
    reason:
      'Admitted, but publishes only through a manual wave1-native-production.yaml dispatch',
    owner: 'vhpx',
    approvedOn: '2026-11-25',
    source: 'none',
  },
  cms: {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-11-30',
    source: 'none',
  },
  pay: {
    reason: 'Hosted manual publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-11-30',
    source: 'none',
  },
  shortener: {
    reason: 'Hosted satellite publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  rewise: {
    reason: 'Hosted satellite publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
  storefront: {
    reason: 'Hosted satellite publisher; automatic promotion remains held',
    owner: 'vhpx',
    approvedOn: '2026-12-16',
    source: 'none',
  },
} satisfies Record<string, ProductionPublicationExemption>;

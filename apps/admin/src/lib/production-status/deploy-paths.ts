/**
 * How each platform project reaches production. The status board shows this
 * beside the live commit so drift reads against its cause: a planner-managed
 * app behind main is a failed release, an explicit hold is expected.
 *
 * Update an entry in the same change that moves an app to another publisher.
 */

export type DeployPathCategory =
  /** Published by the production planner on every promotion. */
  | 'planner'
  /** Published by the wave-1 native producer (wave1-native-production.yaml). */
  | 'wave1'
  /** Republished by the serving-workers production round. */
  | 'serving_round'
  /** Released by its owner through a manual workflow. */
  | 'owner_manual'
  /** Held from production by an explicit decision. */
  | 'hold'
  /** No production publisher exists yet. */
  | 'no_publisher'
  /** The live build cannot be proven without a public build marker. */
  | 'unproven';

export type DeployPathReason =
  | 'qualify_before_release'
  | 'sealed_artifact'
  | 'route_free'
  | 'dedicated_owner'
  | 'r2_qualification'
  | 'hostname_cutover'
  | 'publisher_in_progress'
  | 'serving_round_disabled'
  | 'build_info_unproven';

export interface DeployPath {
  category: DeployPathCategory;
  reason?: DeployPathReason;
}

const path = (
  category: DeployPathCategory,
  reason?: DeployPathReason
): DeployPath => (reason ? { category, reason } : { category });

const servingRound = path('serving_round', 'serving_round_disabled');
const noPublisher = path('no_publisher', 'publisher_in_progress');
const unproven = path('unproven', 'build_info_unproven');

/** Keyed by ProductionProject id. Projects without an entry show no path. */
export const DEPLOY_PATHS: Readonly<Record<string, DeployPath>> = {
  'web-api-core': path('planner'),
  'web-api-ops': path('planner'),
  'web-public-auth': path('planner'),
  'web-dashboard': path('planner'),
  'web-dashboard-apps': path('planner'),
  'web-web-rest': path('planner'),
  gateway: path('planner'),
  tasks: path('planner'),
  meet: path('planner'),
  'meet-realtime': path('planner'),

  apps: path('wave1'),
  calendar: path('wave1'),
  drive: path('wave1'),
  finance: path('wave1'),
  mail: path('wave1'),

  roadmap: servingRound,
  learn: servingRound,
  teach: servingRound,
  nova: servingRound,
  tools: servingRound,
  lms: servingRound,

  admin: path('owner_manual'),
  ai: path('owner_manual'),
  storefront: path('owner_manual'),
  rewise: path('owner_manual', 'qualify_before_release'),
  git: path('owner_manual', 'sealed_artifact'),
  shortener: path('owner_manual', 'route_free'),
  'docs-app': path('owner_manual'),
  slides: path('owner_manual'),
  sheets: path('owner_manual'),
  marketing: path('owner_manual'),
  workspace: path('owner_manual'),

  track: path('hold', 'dedicated_owner'),
  colab: path('hold', 'dedicated_owner'),
  parley: path('hold', 'r2_qualification'),

  chat: path('owner_manual'),
  cms: path('owner_manual'),
  pay: noPublisher,
  forms: path('owner_manual'),
  inventory: noPublisher,

  mastermind: unproven,
  lettin: unproven,
  contacts: unproven,
  hive: unproven,
  mind: unproven,
  whiteboards: unproven,
  playground: unproven,
  office: unproven,
};

import type { PermissionId } from '@tuturuuu/types';
import { GITHUB_OWNER, GITHUB_REPO } from '@tuturuuu/utils/constants';

export const MOBILE_DEPLOYMENT_ENVIRONMENT = 'production' as const;
export const MOBILE_DEPLOYMENT_GITHUB_ENVIRONMENT =
  'mobile-store-beta' as const;
export const MOBILE_DEPLOYMENT_WORKFLOW_FILE =
  '.github/workflows/mobile-deploy-stores.yaml' as const;
export const MOBILE_DEPLOYMENT_OIDC_AUDIENCE =
  'tuturuuu-mobile-deployment' as const;
export const MOBILE_DEPLOYMENT_REPOSITORY =
  `${GITHUB_OWNER}/${GITHUB_REPO}` as const;
/** Store releases are dispatched from main; no other branch receives credentials. */
export const MOBILE_DEPLOYMENT_REF = 'refs/heads/main' as const;
export const MOBILE_DEPLOYMENT_WORKFLOW_REF =
  `${MOBILE_DEPLOYMENT_REPOSITORY}/${MOBILE_DEPLOYMENT_WORKFLOW_FILE}@${MOBILE_DEPLOYMENT_REF}` as const;
/** The signing job runs inline in the workflow, so both refs are identical. */
export const MOBILE_DEPLOYMENT_JOB_WORKFLOW_REF =
  MOBILE_DEPLOYMENT_WORKFLOW_REF;
/**
 * The workflow that delivers the React Native app to internal testers only. It
 * gets the bundle when it presents a CI token with the name below, and that
 * token serves no other workflow. No such token exists by default, so this
 * workflow is off; revoking the token turns it off again at once.
 */
export const MOBILE_INTERNAL_DELIVERY_WORKFLOW_FILE =
  '.github/workflows/mobile-rn-internal-delivery.yaml' as const;
export const MOBILE_INTERNAL_DELIVERY_WORKFLOW_REF =
  `${MOBILE_DEPLOYMENT_REPOSITORY}/${MOBILE_INTERNAL_DELIVERY_WORKFLOW_FILE}@${MOBILE_DEPLOYMENT_REF}` as const;
export const MOBILE_INTERNAL_DELIVERY_TOKEN_NAME =
  'React Native internal delivery' as const;
/**
 * The only workflows that get the bundle. A request must match both refs of one
 * entry; refs of two entries never combine.
 */
export const MOBILE_DEPLOYMENT_WORKFLOWS = [
  {
    firstAttemptOnly: false,
    jobWorkflowRef: MOBILE_DEPLOYMENT_JOB_WORKFLOW_REF,
    workflowRef: MOBILE_DEPLOYMENT_WORKFLOW_REF,
  },
  {
    firstAttemptOnly: true,
    jobWorkflowRef: MOBILE_INTERNAL_DELIVERY_WORKFLOW_REF,
    workflowRef: MOBILE_INTERNAL_DELIVERY_WORKFLOW_REF,
  },
] as const;
/** Immutable GitHub numeric ids; a renamed or recreated repository changes them. */
export const MOBILE_DEPLOYMENT_REPOSITORY_ID = '536896722' as const;
export const MOBILE_DEPLOYMENT_REPOSITORY_OWNER_ID = '107694301' as const;
/** A push to main never publishes; only a release dispatch fetches credentials. */
export const MOBILE_DEPLOYMENT_EVENT_NAMES = ['workflow_dispatch'] as const;
/** Store signing stays on GitHub-hosted runners; self-hosted runners are refused. */
export const MOBILE_DEPLOYMENT_RUNNER_ENVIRONMENT = 'github-hosted' as const;

export const MOBILE_DEPLOYMENT_DRIVE_PREFIX =
  '.tuturuuu/mobile-deployment-vault' as const;
export const MOBILE_DEPLOYMENT_VAULT_PERMISSION =
  'manage_mobile_deployment_vault' as PermissionId;

export const MOBILE_DEPLOYMENT_TOKEN_PREFIX = 'ttr_mobile_ci_' as const;
export const MOBILE_DEPLOYMENT_TOKEN_LOOKUP_LENGTH = 28;

export const EXPECTED_ANDROID_PACKAGE_NAME = 'com.tuturuuu.app.mobile' as const;
export const EXPECTED_IOS_BUNDLE_ID = 'com.tuturuuu.app.mobile' as const;
export const EXPECTED_IOS_WATCH_BUNDLE_ID =
  'com.tuturuuu.app.mobile.watchkitapp' as const;
export const EXPECTED_IOS_WATCH_WIDGETS_BUNDLE_ID =
  'com.tuturuuu.app.mobile.watchkitapp.widgets' as const;
/** Default Google Play track used when none is stored. */
export const GOOGLE_PLAY_TRACK = 'internal' as const;
/** Standard Google Play release tracks selectable for deployment. */
export const MOBILE_DEPLOYMENT_GOOGLE_PLAY_TRACKS = [
  'internal',
  'alpha',
  'beta',
  'production',
] as const;
export type MobileDeploymentGooglePlayTrack =
  (typeof MOBILE_DEPLOYMENT_GOOGLE_PLAY_TRACKS)[number];

export const MOBILE_DEPLOYMENT_PLATFORMS = ['android', 'ios'] as const;
export type MobileDeploymentPlatform =
  (typeof MOBILE_DEPLOYMENT_PLATFORMS)[number];

export const MOBILE_DEPLOYMENT_FILE_KINDS = [
  'android_google_services_json',
  'ios_google_service_info_plist',
  'android_upload_keystore',
  'google_play_service_account_json',
  'apple_distribution_certificate_p12',
  'apple_app_store_provisioning_profile',
  'apple_watch_app_store_provisioning_profile',
  'apple_watch_widgets_app_store_provisioning_profile',
  'app_store_connect_private_key_p8',
] as const;
export type MobileDeploymentFileKind =
  (typeof MOBILE_DEPLOYMENT_FILE_KINDS)[number];

export const MOBILE_DEPLOYMENT_SCALAR_NAMES = [
  'ANDROID_KEYSTORE_ALIAS',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD',
  'GOOGLE_PLAY_PACKAGE_NAME',
  'GOOGLE_PLAY_TRACK',
  'APPLE_BUNDLE_ID',
  'APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD',
  'APPLE_TEAM_ID',
  'APP_STORE_CONNECT_API_KEY_ID',
  'APP_STORE_CONNECT_ISSUER_ID',
] as const;
export type MobileDeploymentScalarName =
  (typeof MOBILE_DEPLOYMENT_SCALAR_NAMES)[number];

export const ANDROID_REQUIRED_FILE_KINDS = [
  'android_google_services_json',
  'android_upload_keystore',
  'google_play_service_account_json',
] as const satisfies readonly MobileDeploymentFileKind[];

export const IOS_REQUIRED_FILE_KINDS = [
  'ios_google_service_info_plist',
  'apple_distribution_certificate_p12',
  'apple_app_store_provisioning_profile',
  'app_store_connect_private_key_p8',
] as const satisfies readonly MobileDeploymentFileKind[];

export const IOS_OPTIONAL_FILE_KINDS = [
  'apple_watch_app_store_provisioning_profile',
  'apple_watch_widgets_app_store_provisioning_profile',
] as const satisfies readonly MobileDeploymentFileKind[];

export const ANDROID_REQUIRED_SCALARS = [
  'ANDROID_KEYSTORE_ALIAS',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEYSTORE_PRIVATE_KEY_PASSWORD',
  'GOOGLE_PLAY_PACKAGE_NAME',
  'GOOGLE_PLAY_TRACK',
] as const satisfies readonly MobileDeploymentScalarName[];

export const IOS_REQUIRED_SCALARS = [
  'APPLE_BUNDLE_ID',
  'APPLE_DISTRIBUTION_CERTIFICATE_PASSWORD',
  'APPLE_TEAM_ID',
  'APP_STORE_CONNECT_API_KEY_ID',
  'APP_STORE_CONNECT_ISSUER_ID',
] as const satisfies readonly MobileDeploymentScalarName[];

export const BLOCKED_ENV_FILE_KEYS = [
  'MOBILE_ANDROID_GOOGLE_SERVICES_JSON_B64',
  'MOBILE_IOS_GOOGLE_SERVICE_INFO_PLIST_B64',
  'ANDROID_UPLOAD_KEYSTORE_B64',
  'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
  'APPLE_DISTRIBUTION_CERTIFICATE_P12_B64',
  'APP_STORE_CONNECT_PRIVATE_KEY',
] as const;

export const MAX_ENV_VALUE_BYTES = 16 * 1024;
export const MAX_SCALAR_VALUE_BYTES = 32 * 1024;
export const MAX_MOBILE_DEPLOYMENT_FILE_BYTES = 2 * 1024 * 1024;

export const FILE_KIND_LABELS: Record<MobileDeploymentFileKind, string> = {
  android_google_services_json: 'Android Firebase google-services.json',
  ios_google_service_info_plist: 'iOS Firebase GoogleService-Info.plist',
  android_upload_keystore: 'Android upload keystore',
  google_play_service_account_json: 'Google Play service account JSON',
  apple_distribution_certificate_p12: 'Apple distribution certificate .p12',
  apple_app_store_provisioning_profile: 'Apple App Store provisioning profile',
  apple_watch_app_store_provisioning_profile:
    'Apple Watch App Store provisioning profile',
  apple_watch_widgets_app_store_provisioning_profile:
    'Apple Watch Widgets App Store provisioning profile',
  app_store_connect_private_key_p8: 'App Store Connect private key .p8',
};

/**
 * Fields that are NOT secrets: their plaintext value may be returned by the
 * state API and shown to authorized vault admins so a stored value can be
 * confirmed after saving. Covers public URLs, fixed app identifiers, public
 * OAuth client ids, feature flags, and the Play track (so its dropdown can
 * preselect the current value).
 */
export const MOBILE_DEPLOYMENT_NON_SECRET_NAMES = new Set<string>([
  'MOBILE_TASK_DESCRIPTION_EDITING_ENABLED',
  'MOBILE_CALENDAR_INTEGRATIONS_ENABLED',
  'API_BASE_URL',
  'TURNSTILE_BASE_URL',
  'GOOGLE_PLAY_PACKAGE_NAME',
  'APPLE_BUNDLE_ID',
  'APPLE_TEAM_ID',
  'NEXT_PUBLIC_SUPABASE_URL',
  'GOOGLE_WEB_CLIENT_ID',
  'GOOGLE_IOS_CLIENT_ID',
  'GOOGLE_PLAY_TRACK',
]);

/**
 * Fields rendered as a fixed-option dropdown instead of a free-text input,
 * keyed by the exact field name. Shared by the edit dialog and server-side
 * scalar validation.
 */
export const MOBILE_DEPLOYMENT_FIELD_OPTIONS: Record<
  string,
  readonly string[]
> = {
  GOOGLE_PLAY_TRACK: MOBILE_DEPLOYMENT_GOOGLE_PLAY_TRACKS,
  MOBILE_TASK_DESCRIPTION_EDITING_ENABLED: ['true', 'false'],
  MOBILE_CALENDAR_INTEGRATIONS_ENABLED: ['true', 'false'],
  GOOGLE_PLAY_PACKAGE_NAME: [EXPECTED_ANDROID_PACKAGE_NAME],
  APPLE_BUNDLE_ID: [EXPECTED_IOS_BUNDLE_ID],
};

export type AppVersionGateStatus =
  | 'checking'
  | 'supported'
  | 'update-recommended'
  | 'update-required';

export interface AppVersionCheckResult {
  platform: 'ios' | 'android' | 'unknown';
  currentVersion: string;
  effectiveVersion: string | null;
  minimumVersion: string | null;
  storeUrl: string | null;
  status: Exclude<AppVersionGateStatus, 'checking'>;
}

/**
 * Returns true when a recommended update prompt should appear for this platform
 * and effective version (re-prompts automatically when effectiveVersion advances).
 */
export function shouldPromptRecommendedUpdate(
  result: AppVersionCheckResult | null,
  dismissedEffectiveVersion: string | null
): boolean {
  if (!result || result.status !== 'update-recommended') return false;
  if (!result.effectiveVersion) return true;
  return dismissedEffectiveVersion !== result.effectiveVersion;
}

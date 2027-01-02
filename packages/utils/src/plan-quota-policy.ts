import { PLAN_LIMITS } from './plan-limits';

export const PLAN_QUOTA_VERSION = '2027-01-03';

export type VersionedPlanTier = 'FREE' | 'PLUS' | 'PRO' | 'MAX' | 'ULTRA';

type MonthlyAiCredits = {
  readonly kind: 'actor' | 'per-seat';
  readonly credits: number;
};

type PlanQuota = {
  readonly monthlyAiCredits: MonthlyAiCredits;
  readonly privateVoiceMonthlySeconds: number;
  readonly taskBoardsPerWorkspace: number;
  readonly driveGiB: number;
  readonly meetMonthlyParticipantMinutes: number;
  readonly meetMonthlyTranscribedAudioMinutes: number;
  readonly monthlyFormSubmissions: number;
  readonly monthlyStandardAutomationRuns: number;
};

// AI credits, Drive and Meet minutes come from PLAN_LIMITS and count per
// person: the actor on Free, a paid seat otherwise.
export const PLAN_QUOTAS = {
  FREE: quota('FREE', 10, 15, 15, 100),
  PLUS: quota('PLUS', 35, 60, 90, 500),
  PRO: quota('PRO', 75, 120, 240, 2_000),
  MAX: quota('MAX', 240, 300, 900, 8_000),
  ULTRA: quota('ULTRA', 480, 600, 1_800, 20_000),
} satisfies Record<VersionedPlanTier, PlanQuota>;

function quota(
  tier: VersionedPlanTier,
  privateVoiceMonthlyMinutes: number,
  taskBoardsPerWorkspace: number,
  meetMonthlyTranscribedAudioMinutes: number,
  monthlyRunsPerMeter: number
): PlanQuota {
  const { aiCredits, driveGiB, meetPersonMinutes } = PLAN_LIMITS[tier];
  return {
    monthlyAiCredits: {
      kind: tier === 'FREE' ? 'actor' : 'per-seat',
      credits: aiCredits,
    },
    privateVoiceMonthlySeconds: privateVoiceMonthlyMinutes * 60,
    taskBoardsPerWorkspace,
    driveGiB,
    meetMonthlyParticipantMinutes: meetPersonMinutes,
    meetMonthlyTranscribedAudioMinutes,
    monthlyFormSubmissions: monthlyRunsPerMeter,
    monthlyStandardAutomationRuns: monthlyRunsPerMeter,
  };
}

export type PlanEnrollment = Readonly<{
  version: typeof PLAN_QUOTA_VERSION;
  tier: VersionedPlanTier;
}>;

export function resolvePlanQuota(enrollment: PlanEnrollment | null) {
  if (enrollment?.version !== PLAN_QUOTA_VERSION) return null;

  return {
    limits: PLAN_QUOTAS[enrollment.tier],
    aiScope: enrollment.tier === 'FREE' ? 'actor' : 'paid-seat',
    renewalInterval: 'monthly',
    automaticOverage: false,
  } as const;
}

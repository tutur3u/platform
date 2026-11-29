import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
export const upskiiLiveMode = z.enum(['host-paced', 'self-paced']);
export const upskiiLiveDuration = z.number().int().min(30).max(7200);
export const upskiiLiveQuestionIndex = z.number().int().min(0).max(99);

export const upskiiLivePolicy = z.strictObject({
  revision: id,
  questionCount: z.number().int().min(1).max(100),
  allowGuests: z.boolean(),
  maxDurationSeconds: upskiiLiveDuration,
});

export const upskiiLiveLaunch = z.strictObject({
  action: z.literal('live_launch'),
  mode: upskiiLiveMode,
  durationSeconds: upskiiLiveDuration,
  leaderboard: z.boolean(),
});

export const upskiiLiveControl = z.discriminatedUnion('action', [
  upskiiLiveLaunch,
  z.strictObject({
    action: z.literal('live_advance'),
    questionIndex: upskiiLiveQuestionIndex,
  }),
  z.strictObject({ action: z.literal('live_close') }),
  z.strictObject({ action: z.literal('live_reveal') }),
]);

export type UpskiiLiveControl = z.infer<typeof upskiiLiveControl>;
export type UpskiiLivePolicy = z.infer<typeof upskiiLivePolicy>;

export type UpskiiLiveView = Pick<
  UpskiiLivePolicy,
  'questionCount' | 'allowGuests'
> & {
  mode: z.infer<typeof upskiiLiveMode>;
  leaderboard: boolean;
  startAt: number;
  deadlineAt: number;
  questionIndex: number;
  closed: boolean;
  revealed: boolean;
};

export type UpskiiLiveProgress = { started: number; submitted: number };

export type UpskiiLiveProgressMessage = {
  type: 'upskii.live.progress';
  presentationKey: string;
  progress: UpskiiLiveProgress;
};

export type UpskiiLiveReceipt = 'started' | 'submitted';

export const upskiiLiveDisplayName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^@\p{Cc}\p{Cf}]+$/u);
export const upskiiLiveLeaderboard = z.array(upskiiLiveDisplayName).max(50);

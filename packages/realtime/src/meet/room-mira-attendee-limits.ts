import { z } from 'zod';

export const MIRA_ATTENDEE_RATE_WINDOW_MS = 60_000;
export const MIRA_ATTENDEE_PRESETS = {
  normal: { perPerson: 2, perMinute: 4, perMeeting: 30 },
  workshop: { perPerson: 6, perMinute: 20, perMeeting: 300 },
  event: { perPerson: 12, perMinute: 40, perMeeting: 800 },
  event_staff: { perPerson: 60, perMinute: 240, perMeeting: 10_000 },
} as const;

const limitValues = (
  ceiling: (typeof MIRA_ATTENDEE_PRESETS)[keyof typeof MIRA_ATTENDEE_PRESETS]
) =>
  z.strictObject({
    perPerson: z.number().int().min(1).max(ceiling.perPerson),
    perMinute: z.number().int().min(1).max(ceiling.perMinute),
    perMeeting: z.number().int().min(1).max(ceiling.perMeeting),
  });

const staffCeiling = MIRA_ATTENDEE_PRESETS.event_staff;
const staffLimitValues = z.strictObject({
  perPerson: z.number().int().min(1).max(staffCeiling.perPerson).nullable(),
  perMinute: z.number().int().min(1).max(staffCeiling.perMinute).nullable(),
  perMeeting: z.number().int().min(1).max(staffCeiling.perMeeting).nullable(),
});

export const miraAttendeeLimitsInput = z.union([
  z.strictObject({ preset: z.enum(['normal', 'workshop', 'event']) }),
  z.strictObject({
    preset: z.literal('custom'),
    limits: limitValues(MIRA_ATTENDEE_PRESETS.event),
  }),
  z.strictObject({
    preset: z.literal('event_staff'),
    limits: staffLimitValues.optional(),
  }),
]);

export type MiraAttendeeLimitsInput = z.infer<typeof miraAttendeeLimitsInput>;
export type MiraAttendeeLimits = z.infer<typeof staffLimitValues>;
export type MiraAttendeeLimitsSettings = {
  preset: MiraAttendeeLimitsInput['preset'];
  limits: MiraAttendeeLimits;
};

export function resolveMiraAttendeeLimits(
  input: MiraAttendeeLimitsInput = { preset: 'normal' }
): MiraAttendeeLimitsSettings {
  return {
    preset: input.preset,
    limits:
      input.preset === 'custom'
        ? input.limits
        : input.preset === 'event_staff'
          ? (input.limits ?? MIRA_ATTENDEE_PRESETS.event_staff)
          : MIRA_ATTENDEE_PRESETS[input.preset],
  };
}

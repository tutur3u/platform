import { z } from 'zod';

/**
 * Proactive Mira room settings. They are room settings like any other, so a
 * workspace presets them in its meeting defaults and a host changes them in a
 * call; each key resolves on its own as meeting override, then workspace
 * default, then the platform value below.
 *
 * This module depends on zod only, so the workspace defaults schema and the
 * realtime token can carry the keys without importing room state.
 */
export const MEET_PROACTIVE_SERVER_LIMITS = {
  /** Most answers a room may reserve per budget window. */
  perWindow: 8,
  /** Most answers one account may reserve per budget window. */
  perAccount: 3,
  /** Longest wait for a person to answer before Mira does, in seconds. */
  maxDelaySeconds: 30,
} as const;

export const meetProactiveConfidenceSchema = z.enum([
  'relaxed',
  'balanced',
  'strict',
]);
export type MeetProactiveConfidence = z.infer<
  typeof meetProactiveConfidenceSchema
>;
export const meetProactiveAudienceSchema = z.enum(['everyone', 'members']);
export const meetProactiveLengthSchema = z.enum([
  'brief',
  'standard',
  'detailed',
]);
export type MeetProactiveLength = z.infer<typeof meetProactiveLengthSchema>;
export const meetProactiveLanguageSchema = z.enum(['auto', 'vi', 'en']);
export type MeetProactiveLanguage = z.infer<typeof meetProactiveLanguageSchema>;

export const meetProactiveSettingsShape = {
  /** Mira answers unmentioned chat questions; on unless turned off. */
  miraProactive: z.boolean().optional(),
  /** Seconds Mira waits for a person to answer first; 0 answers at once. */
  miraProactiveDelay: z
    .number()
    .int()
    .min(0)
    .max(MEET_PROACTIVE_SERVER_LIMITS.maxDelaySeconds)
    .optional(),
  /** How sure Mira must be before she answers. */
  miraProactiveConfidence: meetProactiveConfidenceSchema.optional(),
  /** Whose questions Mira answers. */
  miraProactiveAudience: meetProactiveAudienceSchema.optional(),
  /** Mira answers typed chat questions. */
  miraProactiveTyped: z.boolean().optional(),
  /** Mira answers questions spoken in the call. */
  miraProactiveSpoken: z.boolean().optional(),
  miraProactiveLength: meetProactiveLengthSchema.optional(),
  /** Reply language; auto follows the room's chat. */
  miraProactiveLanguage: meetProactiveLanguageSchema.optional(),
  /** Answers the room may get per budget window. */
  miraProactiveRoomLimit: z
    .number()
    .int()
    .min(1)
    .max(MEET_PROACTIVE_SERVER_LIMITS.perWindow)
    .optional(),
  /** Answers each person may get per budget window. */
  miraProactiveAccountLimit: z
    .number()
    .int()
    .min(1)
    .max(MEET_PROACTIVE_SERVER_LIMITS.perAccount)
    .optional(),
  /** Mira suggestion cards, such as clarifying a term many people ask about. */
  miraSuggestions: z.boolean().optional(),
  /** Questions sharing a term before Mira offers to clarify it. */
  miraSuggestionQuestions: z.number().int().min(2).max(10).optional(),
  /** Minutes of chat those questions are counted over. */
  miraSuggestionMinutes: z.number().int().min(1).max(30).optional(),
};

export const meetProactiveSettingsSchema = z.object(meetProactiveSettingsShape);
export type MeetProactiveSettings = z.infer<typeof meetProactiveSettingsSchema>;
export type MeetProactiveSettingKey = keyof MeetProactiveSettings;
export const MEET_PROACTIVE_SETTING_KEYS = Object.keys(
  meetProactiveSettingsShape
) as MeetProactiveSettingKey[];

export const PLATFORM_PROACTIVE_SETTINGS = {
  miraProactive: true,
  miraProactiveDelay: 0,
  miraProactiveConfidence: 'balanced',
  miraProactiveAudience: 'everyone',
  miraProactiveTyped: true,
  miraProactiveSpoken: false,
  miraProactiveLength: 'standard',
  miraProactiveLanguage: 'auto',
  miraProactiveRoomLimit: MEET_PROACTIVE_SERVER_LIMITS.perWindow,
  miraProactiveAccountLimit: MEET_PROACTIVE_SERVER_LIMITS.perAccount,
  miraSuggestions: true,
  miraSuggestionQuestions: 3,
  miraSuggestionMinutes: 10,
} as const satisfies Required<MeetProactiveSettings>;

export type EffectiveProactiveSettings = {
  -readonly [K in MeetProactiveSettingKey]-?: NonNullable<
    MeetProactiveSettings[K]
  >;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.trunc(value)));

/**
 * The proactive settings a room applies. A value that no longer validates
 * takes the platform value, and numbers stay within the server limits, so a
 * stored or patched setting can only narrow what the room allows.
 */
export function effectiveProactiveSettings(
  settings: Partial<Record<MeetProactiveSettingKey, unknown>> | undefined
): EffectiveProactiveSettings {
  const effective = {
    ...PLATFORM_PROACTIVE_SETTINGS,
  } as EffectiveProactiveSettings;
  for (const key of MEET_PROACTIVE_SETTING_KEYS) {
    const parsed = meetProactiveSettingsShape[key].safeParse(settings?.[key]);
    if (parsed.success && parsed.data !== undefined)
      Object.assign(effective, { [key]: parsed.data });
  }
  effective.miraProactiveRoomLimit = clamp(
    effective.miraProactiveRoomLimit,
    1,
    MEET_PROACTIVE_SERVER_LIMITS.perWindow
  );
  effective.miraProactiveAccountLimit = clamp(
    effective.miraProactiveAccountLimit,
    1,
    MEET_PROACTIVE_SERVER_LIMITS.perAccount
  );
  effective.miraProactiveDelay = clamp(
    effective.miraProactiveDelay,
    0,
    MEET_PROACTIVE_SERVER_LIMITS.maxDelaySeconds
  );
  return effective;
}

/** Lowest model-stated confidence, out of 100, each level answers at. */
export const MEET_PROACTIVE_CONFIDENCE_THRESHOLD: Record<
  MeetProactiveConfidence,
  number
> = { relaxed: 50, balanced: 70, strict: 90 };

/** How the room asks generation to word a proactive answer. */
export type MeetProactiveAnswerOptions = {
  confidence: MeetProactiveConfidence;
  length: MeetProactiveLength;
  language: MeetProactiveLanguage;
};

export const meetProactiveAnswerOptionsSchema = z.object({
  confidence: meetProactiveConfidenceSchema,
  length: meetProactiveLengthSchema,
  language: meetProactiveLanguageSchema,
});

export function proactiveAnswerOptions(
  settings: EffectiveProactiveSettings
): MeetProactiveAnswerOptions {
  return {
    confidence: settings.miraProactiveConfidence,
    length: settings.miraProactiveLength,
    language: settings.miraProactiveLanguage,
  };
}

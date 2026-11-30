import { z } from 'zod';
import { CLI_EXIT, CliError } from '../cli-contracts';

/**
 * A settings update payload is untrusted input, whether it comes from a flag
 * or a file another account could have authored. Each section accepts only the
 * fields its Upskii endpoint reads, with their types; unknown keys and values
 * that look like credentials are refused before a request is built, so a
 * mistakenly chosen file never leaves the machine.
 */
const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9_-]+$/u);
const text = (max: number) => z.string().max(max);
const identifier = z.string().regex(/^[a-z][a-z_]{0,31}$/u);

const classPatchFields = {
  approvalMode: z.enum(['auto', 'manual']),
  background: identifier,
  courseLevel: identifier,
  description: text(10_000),
  endsAt: z.string().max(40).nullable(),
  enrollmentMode: identifier,
  gradeLevel: text(500),
  internalCode: text(200),
  keywordTags: z.array(text(100)).max(30),
  primaryColor: identifier,
  startsAt: z.string().max(40).nullable(),
  subject: text(500),
  targetAudience: text(500),
  title: text(500),
  visibility: z.enum(['draft', 'private', 'public']),
};

const profileList = z.union([text(2000), z.array(text(200)).max(30)]);

export const settingsSectionSchemas = {
  assessment: z
    .object({
      gradingStrictness: z.enum(['lenient', 'balanced', 'strict']),
      feedbackStyle: z.enum(['brief', 'guided', 'detailed']),
      rubricDefault: z.enum(['criteria', 'holistic', 'analytic']),
      expectedRevision: z.uuid().nullable(),
    })
    .strict(),
  class: z.union([
    z.object({ classId: id, regenerateJoinCode: z.literal(true) }).strict(),
    z
      .object({ classId: id })
      .extend(z.object(classPatchFields).partial().shape)
      .strict()
      .refine((value) => Object.keys(value).length > 1),
  ]),
  display: z
    .object({
      hideVersionBadge: z.boolean(),
      marketplaceEnabled: z.boolean(),
      slideStudioEnabled: z.boolean(),
    })
    .partial()
    .strict(),
  membership: z
    .object({
      classId: id,
      role: z.enum(['admin', 'member', 'student']),
      userId: id,
    })
    .strict(),
  models: z
    .object({
      task: z.enum(['tutor', 'writing', 'grading']),
      connectionId: id.nullable(),
    })
    .strict(),
  profile: z.discriminatedUnion('section', [
    z
      .object({
        section: z.literal('identity'),
        name: text(200).optional(),
        publicSlug: text(80).optional(),
      })
      .strict(),
    z
      .object({
        section: z.literal('about'),
        headline: text(200).optional(),
        bio: text(4000).optional(),
        location: text(200).optional(),
      })
      .strict(),
    z
      .object({
        section: z.literal('teaching'),
        schoolName: text(200).optional(),
        gradeLevel: text(100).optional(),
        subjects: profileList.optional(),
        initialNeeds: profileList.optional(),
        teachingLevels: profileList.optional(),
      })
      .strict(),
    z
      .object({
        section: z.literal('section'),
        item: z
          .object({
            id: text(100).optional(),
            type: z.enum([
              'education',
              'certification',
              'experience',
              'social',
              'link',
            ]),
            title: text(200),
            subtitle: text(200).optional(),
            description: text(2000).optional(),
            url: text(1000).optional(),
            startedAt: text(10).nullable().optional(),
            endedAt: text(10).nullable().optional(),
            sortOrder: z.number().int().min(0).max(1000).optional(),
          })
          .strict(),
      })
      .strict(),
    z.object({ section: z.literal('delete-section'), id: text(100) }).strict(),
  ]),
  tutor: z
    .object({
      tone: z.enum(['warm', 'neutral', 'concise']),
      responseLanguage: z.enum(['vi', 'en', 'match_learner']),
      hintLevel: z.enum(['nudge', 'step', 'worked_example']),
      teachingStyle: z.enum(['socratic', 'direct']),
    })
    .strict(),
  voice: z.union([
    z
      .object({
        voice: z.enum([
          'Achernar',
          'Aoede',
          'Charon',
          'Fenrir',
          'Kore',
          'Leda',
          'Orus',
          'Puck',
        ]),
        pace: z.enum(['slow', 'normal', 'brisk']),
        language: z.enum(['vi', 'en']),
      })
      .strict(),
    z.object({ reset: z.literal(true) }).strict(),
  ]),
} as const;

export type UpdatableSettingsSection = keyof typeof settingsSectionSchemas;

export function isUpdatableSettingsSection(
  section: string
): section is UpdatableSettingsSection {
  return Object.hasOwn(settingsSectionSchemas, section);
}

/** Credential shapes refused in any settings value. */
const secretPatterns = [
  /-----BEGIN [A-Z0-9 ]+-----/u,
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/u,
  /\bsk-[A-Za-z0-9_-]{12,}/u,
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9]{16,}/u,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/u,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /\bAIza[0-9A-Za-z_-]{30,}/u,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
  /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/iu,
  /session_token=/iu,
  /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*\S{8,}/iu,
  /(?<![0-9A-Fa-f])[0-9A-Fa-f]{32,}(?![0-9A-Fa-f])/u,
];

/** A long unbroken run mixing upper case, lower case and digits. */
function looksLikeKeyMaterial(value: string) {
  return value
    .split(/[^A-Za-z0-9_+/=-]+/u)
    .some(
      (run) =>
        run.length >= 32 &&
        /[A-Z]/u.test(run) &&
        /[a-z]/u.test(run) &&
        /\d/u.test(run)
    );
}

function characterClass(char: string) {
  if (char >= '0' && char <= '9') return 0;
  return char === char.toLowerCase() ? 1 : 2;
}

/**
 * Base64, base64url or base32 encoded key material of 32 or more characters.
 * Random encodings switch between lower case, upper case and digits on most
 * characters, while words, slugs and paths switch only at word boundaries.
 */
function looksLikeEncodedToken(value: string) {
  // UUIDs are identifiers, not key material.
  const withoutUuids = value.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu,
    ' '
  );
  return withoutUuids.split(/[^A-Za-z0-9+/=_-]+/u).some((run) => {
    if (run.length < 32) return false;
    const alnum = run.replace(/[^A-Za-z0-9]/gu, '');
    if (alnum.length < 28 || !/\d/u.test(alnum) || !/[A-Za-z]/u.test(alnum))
      return false;
    let switches = 0;
    for (let index = 1; index < alnum.length; index += 1)
      if (characterClass(alnum[index]!) !== characterClass(alnum[index - 1]!))
        switches += 1;
    return switches / (alnum.length - 1) >= 0.3;
  });
}

export function looksLikeSecret(value: string) {
  return (
    secretPatterns.some((pattern) => pattern.test(value)) ||
    looksLikeKeyMaterial(value) ||
    looksLikeEncodedToken(value)
  );
}

function containsSecret(value: unknown): boolean {
  if (typeof value === 'string') return looksLikeSecret(value);
  if (Array.isArray(value)) return value.some(containsSecret);
  if (value && typeof value === 'object')
    return Object.entries(value).some(
      ([key, item]) => looksLikeSecret(key) || containsSecret(item)
    );
  return false;
}

const MAX_PAYLOAD_BYTES = 64 * 1024;

function plainJson(value: unknown, depth = 0): boolean {
  if (value === null || ['boolean', 'string'].includes(typeof value))
    return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (depth >= 3 || typeof value !== 'object') return false;
  if (Array.isArray(value))
    return value.every((item) => plainJson(item, depth + 1));
  return (
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.values(value).every((item) => plainJson(item, depth + 1))
  );
}

export function parseSettingsPayload(
  input: unknown,
  source: string,
  section: string
): Record<string, unknown> {
  const refuse = (code: string, message: string): never => {
    throw new CliError({ code, exitCode: CLI_EXIT.usage, message });
  };
  if (!isUpdatableSettingsSection(section))
    refuse(
      'SETTINGS_SECTION_NOT_UPDATABLE',
      `That settings section has no update endpoint. Use one of: ${Object.keys(settingsSectionSchemas).join(', ')}.`
    );
  const plain =
    input !== null &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    plainJson(input);
  if (
    !plain ||
    Object.keys(input as object).length === 0 ||
    JSON.stringify(input).length > MAX_PAYLOAD_BYTES
  )
    refuse(
      'INVALID_JSON_PAYLOAD',
      `${source} must be a non-empty JSON object of settings.`
    );
  // Values are never echoed: a refused payload may hold a credential.
  if (containsSecret(input))
    refuse(
      'SECRET_IN_SETTINGS_PAYLOAD',
      `${source} contains a value that looks like a credential. Settings never take tokens, keys or passwords.`
    );
  const parsed =
    settingsSectionSchemas[section as UpdatableSettingsSection].safeParse(
      input
    );
  if (!parsed.success) {
    // Key names are untrusted input as well: report counts only.
    let unknownKeys = 0;
    let invalidFields = 0;
    for (const issue of parsed.error.issues)
      if (issue.code === 'unrecognized_keys') unknownKeys += issue.keys.length;
      else invalidFields += 1;
    const counts = [
      unknownKeys
        ? `${unknownKeys} unknown key${unknownKeys === 1 ? '' : 's'}`
        : '',
      invalidFields
        ? `${invalidFields} invalid or missing field${invalidFields === 1 ? '' : 's'}`
        : '',
    ].filter(Boolean);
    refuse(
      'INVALID_JSON_PAYLOAD',
      `${source} does not match the "${section}" settings schema${counts.length ? ` (${counts.join(', ')})` : ''}.`
    );
  }
  return parsed.data as Record<string, unknown>;
}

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
            description: text(4000).optional(),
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
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u,
  /\bAIza[0-9A-Za-z_-]{30,}/u,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
  /\b(?:xapp-|glpat-|hf_|npm_|pypi-|whsec_)[A-Za-z0-9_-]{12,}/u,
  /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/iu,
  /(?<![0-9A-Fa-f])[0-9A-Fa-f]{24,}(?![0-9A-Fa-f])/u,
  /\/\/[^\s/?#\\<>"'`]*@/u,
];

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const URL_PATTERN =
  /(?:(?:\bhttps?:|(?<![\w/]))\/\/|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,8}[a-z]{2,63}(?::\d{1,5})?(?=[/?#]))[^\s<>"'`]+/giu;
const ENCODED_TOKEN_PATTERN =
  /[A-Za-z0-9+/_-]+(?:={1,6}(?![A-Za-z0-9+/_=-]))?/gu;
const LONG_CONSONANT_RUN = /[b-df-hj-np-tv-xz]{5}/iu;
const COMMON_WORD_PAIRS = new Set(
  'th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ra ce li ch ll be ma si om ur'.split(
    ' '
  )
);
const identifierFields = new Set([
  'classId',
  'connectionId',
  'expectedRevision',
  'id',
  'userId',
]);

function isCredentialField(name: string) {
  const normalized = name
    .replace(/([A-Z])([A-Z][a-z])/gu, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toLowerCase();
  return /(?:^|[. _-])(?:api[ _-]?key|private[ _-]?key|signing[ _-]?key|access[ _-]?key|tokens?|passwords?|passwd|secrets?|credentials?|authorization|cookies?|bearer|jwt)(?:$|[. _-])/u.test(
    normalized
  );
}

function characterClass(char: string) {
  if (char >= '0' && char <= '9') return 0;
  return char === char.toLowerCase() ? 1 : 2;
}

function characterEntropy(value: string) {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const frequency = count / value.length;
    entropy -= frequency * Math.log2(frequency);
  }
  return entropy;
}

function hasCanonicalEnd(value: string, alphabet: string, bitsPerChar: number) {
  const paddingBits = (value.length * bitsPerChar) % 8;
  return (alphabet.indexOf(value.at(-1)!) & ((1 << paddingBits) - 1)) === 0;
}

function looksLikeTextWord(value: string) {
  const vowels = value.match(/[aeiouy]/giu)?.length ?? 0;
  return (
    /^[A-Z]?[a-z]+$/u.test(value) &&
    vowels * 5 >= value.length &&
    !LONG_CONSONANT_RUN.test(value) &&
    new Set(value.toLowerCase()).size >= 6
  );
}

function looksLikeTextSlug(value: string) {
  const parts = value.split(/[-_]/u);
  return (
    parts.length > 1 &&
    parts.every(
      (part) =>
        /^\d{1,4}$/u.test(part) ||
        (/^[a-z]+$/u.test(part) &&
          /[aeiouy]/u.test(part) &&
          !LONG_CONSONANT_RUN.test(part))
    )
  );
}

function looksLikeCasedText(value: string) {
  if (!/^[A-Za-z]+$/u.test(value)) return false;
  const normalized = value.toLowerCase();
  if ((normalized.match(/[aeiouy]/gu)?.length ?? 0) * 5 < value.length)
    return false;

  // Casing alone is weak evidence. An all-caps word needs low entropy, and
  // CamelCase needs word-shaped segments as well as common letter pairs.
  if (/^[A-Z]+$/u.test(value)) {
    if (
      value.length > 32 ||
      characterEntropy(normalized) > 3.6 ||
      LONG_CONSONANT_RUN.test(value)
    )
      return false;
  } else {
    const words = value.split(/(?<=[a-z])(?=[A-Z])/u);
    if (
      words.length < 2 ||
      characterEntropy(normalized) > 4.2 ||
      !words.every(
        (word) =>
          /^[A-Z]?[a-z]{2,}$/u.test(word) &&
          /[aeiouy]/iu.test(word) &&
          !LONG_CONSONANT_RUN.test(word)
      )
    )
      return false;
  }

  let commonPairs = 0;
  for (let index = 1; index < normalized.length; index += 1)
    if (COMMON_WORD_PAIRS.has(normalized.slice(index - 1, index + 1)))
      commonPairs += 1;
  return commonPairs * 3 >= normalized.length - 1;
}

function looksLikeBase32(token: string, allowsWords: boolean) {
  const match = /^([A-Z2-7]+)(=*)$/iu.exec(token);
  if (!match) return false;
  const [, encoded = '', padding = ''] = match;
  const length = encoded.length;
  if (
    length < 16 ||
    ![0, 2, 4, 5, 7].includes(length % 8) ||
    (padding.length > 0 && (length % 8) + padding.length !== 8)
  )
    return false;
  const alphabet = encoded.toUpperCase();
  // Recognize 10- to 20-byte seeds by shape. Padding or digits also mark
  // lowercase encodings while allowing ordinary lowercase words.
  if (
    length <= 32 &&
    (encoded === alphabet || padding !== '' || /[2-7]/u.test(encoded))
  )
    return true;
  const canonical = hasCanonicalEnd(alphabet, BASE32_ALPHABET, 5);
  const entropy = characterEntropy(alphabet);
  if (canonical && entropy >= 4) return true;
  // Lowercase word-shaped values can resemble unpadded Base32.
  if (!padding && allowsWords && looksLikeTextWord(encoded)) return false;
  if (encoded === encoded.toLowerCase()) return length >= 21 && canonical;
  return length >= 24 && entropy >= 3.65;
}

function looksLikeBase64(token: string, allowsWords: boolean) {
  const match = /^([A-Za-z0-9+/]+|[A-Za-z0-9_-]+)(={0,2})$/u.exec(token);
  if (!match) return false;
  const [, encoded = '', padding = ''] = match;
  const length = encoded.length;
  const canonicalUrlEncoding =
    !padding &&
    length >= 22 &&
    length <= 86 &&
    length % 4 !== 1 &&
    /^[A-Za-z0-9_-]+$/u.test(encoded) &&
    hasCanonicalEnd(encoded, BASE64URL_ALPHABET, 6);
  if (
    canonicalUrlEncoding &&
    (characterEntropy(encoded) >= 4.2 ||
      /[A-Z]/u.test(encoded.slice(1)) ||
      (/^[A-Z]/u.test(encoded) &&
        /[a-z]/u.test(encoded) &&
        /[0-9_-]/u.test(encoded)))
  )
    return true;
  // Common short unpadded encodings overlap with words and slugs.
  const is16ByteEncoding = length === 22 && /[AQgw]$/u.test(encoded);
  if (is16ByteEncoding && padding) return padding === '==';
  if (is16ByteEncoding || (canonicalUrlEncoding && length === 27)) {
    return (
      !allowsWords ||
      (!looksLikeTextWord(encoded) && !looksLikeTextSlug(encoded))
    );
  }
  const urlSafe = /[-_]/u.test(encoded);
  if (
    length < (padding ? 22 : 32) ||
    (padding
      ? (length % 4) + padding.length !== 4
      : !urlSafe && length % 4 === 1)
  )
    return false;
  const alnum = encoded.replace(/[^A-Za-z0-9]/gu, '');
  if (alnum.length < 20) return false;
  let switches = 0;
  for (let index = 1; index < alnum.length; index += 1)
    if (characterClass(alnum[index]!) !== characterClass(alnum[index - 1]!))
      switches += 1;
  return (
    switches / (alnum.length - 1) >= 0.3 ||
    (encoded.includes('_') && characterEntropy(encoded) >= 4)
  );
}

function looksLikeEncodedPart(part: string, allowsWords: boolean) {
  return (
    (looksLikeBase64(part, allowsWords) ||
      looksLikeBase32(part, allowsWords)) &&
    (!allowsWords || !looksLikeCasedText(part))
  );
}

function looksLikeEncodedToken(value: string, allowsWords: boolean) {
  // Keep UUID identifiers while inspecting any adjacent key material.
  const withoutUuids = value.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu,
    ' '
  );
  // Keep trailing Base32/Base64 padding and inspect assignment values on
  // their own whenever an equals sign is followed by more token characters.
  for (const [token] of withoutUuids.matchAll(ENCODED_TOKEN_PATTERN)) {
    if (looksLikeEncodedPart(token, allowsWords)) return true;
    if (
      token.includes('/') &&
      token.split('/').some((part) => looksLikeEncodedPart(part, allowsWords))
    )
      return true;
  }
  return false;
}

function containsCredentialAssignment(value: string) {
  for (const match of value.matchAll(
    /\b([A-Za-z][A-Za-z0-9_.-]{0,63})["']?\s*[:=]\s*(?=\S)/gu
  )) {
    if (isCredentialField(match[1]!)) return true;
  }
  return false;
}

function looksLikeCredentialText(value: string, allowsWords: boolean) {
  return (
    secretPatterns.some((pattern) => pattern.test(value)) ||
    containsCredentialAssignment(value) ||
    looksLikeEncodedToken(value, allowsWords)
  );
}

function decodeUrlComponent(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    // Inspect valid ASCII escapes even if another byte is malformed.
    return value.replace(/%([0-7][0-9a-f])/giu, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16))
    );
  }
}

export function looksLikeSecret(value: string, allowsWords = true) {
  if (looksLikeCredentialText(value, allowsWords)) return true;
  for (const [link] of value.matchAll(URL_PATTERN)) {
    const trimmed = link.replace(/[)\]},.!?;:]+$/u, '');
    const address = /^(?:https?:)?\/\//iu.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const url = URL.parse(address, 'https://example.invalid');
    if (!url) continue;
    if (url.username || url.password) return true;
    for (const [name, parameter] of url.searchParams) {
      if (
        (parameter && isCredentialField(name)) ||
        looksLikeCredentialText(parameter, allowsWords)
      )
        return true;
    }
    if (
      url.pathname
        .split('/')
        .some((part) =>
          looksLikeCredentialText(decodeUrlComponent(part), allowsWords)
        )
    )
      return true;
    const fragment = url.hash.slice(1);
    if (looksLikeCredentialText(decodeUrlComponent(fragment), allowsWords))
      return true;
    for (const parameter of new URLSearchParams(fragment).values())
      if (looksLikeCredentialText(parameter, allowsWords)) return true;
  }
  return false;
}

function containsSecret(value: unknown, allowsWords = true): boolean {
  if (typeof value === 'string') return looksLikeSecret(value, allowsWords);
  if (Array.isArray(value))
    return value.some((item) => containsSecret(item, allowsWords));
  if (value && typeof value === 'object')
    return Object.entries(value).some(
      ([key, item]) =>
        isCredentialField(key) ||
        looksLikeSecret(key) ||
        containsSecret(item, !identifierFields.has(key))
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

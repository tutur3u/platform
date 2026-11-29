import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import { toSafeUpskiiUrl } from '@tuturuuu/realtime/meet/room-upskii-presentation';

export const UPSKII_ASSESSMENT_TYPES = ['quiz', 'assignment', 'exam'] as const;
export type UpskiiAssessmentType = (typeof UPSKII_ASSESSMENT_TYPES)[number];

export const UPSKII_ASSESSMENT_STATUSES = [
  'upcoming',
  'open',
  'closed',
] as const;
export type UpskiiAssessmentStatus =
  (typeof UPSKII_ASSESSMENT_STATUSES)[number];

/**
 * The optional descriptive fields a class, lesson or assessment card shows.
 * Each is null until the content route sends it, and every card reads well
 * without any of them.
 */
export type UpskiiItemDetails = {
  /** `https` on the pinned Upskii origin only. */
  imageUrl: string | null;
  subject: string | null;
  grade: string | null;
  /** Whole percent, 0 to 100. */
  progress: number | null;
  /** Set explicitly by Upskii for the account's own private space. */
  personal: boolean | null;
  module: { id: string; title: string } | null;
  published: boolean | null;
  assessmentType: UpskiiAssessmentType | null;
  dueAt: string | null;
  status: UpskiiAssessmentStatus | null;
};

const controlCharacters =
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

function text(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(controlCharacters, ' ').trim().slice(0, max);
  return cleaned || null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]) {
  return typeof value === 'string' &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function percent(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.min(100, Math.max(0, value)));
}

function isoDate(value: unknown) {
  const raw = text(value, 64);
  return raw && Number.isFinite(Date.parse(raw)) ? raw : null;
}

function moduleOf(value: unknown) {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const id = text(record.id, 128);
  const title = text(record.title, 160);
  return id && title ? { id, title } : null;
}

/**
 * Reads the descriptive fields an item may carry. Anything malformed is
 * dropped rather than repaired, and images are kept only on the Upskii origin.
 */
export function readUpskiiDetails(item: UpskiiContentItem): UpskiiItemDetails {
  const raw = item as unknown as Record<string, unknown>;
  return {
    imageUrl: toSafeUpskiiUrl(raw.coverUrl ?? raw.thumbnailUrl ?? null),
    subject: text(raw.subject, 80),
    grade: text(raw.grade, 40),
    progress: percent(raw.progress),
    personal: typeof raw.personal === 'boolean' ? raw.personal : null,
    module: moduleOf(raw.module),
    published: typeof raw.published === 'boolean' ? raw.published : null,
    assessmentType: oneOf(raw.assessmentType, UPSKII_ASSESSMENT_TYPES),
    dueAt: isoDate(raw.dueAt),
    status: oneOf(raw.status, UPSKII_ASSESSMENT_STATUSES),
  };
}

/**
 * The names Upskii gives a new account's private space. Used only when the
 * item does not say whether it is personal.
 */
const PERSONAL_SPACE_TITLES = new Set([
  'không gian riêng',
  'personal',
  'personal space',
  'personal workspace',
]);

export function isUpskiiPersonalSpace(item: UpskiiContentItem) {
  const flag = readUpskiiDetails(item).personal;
  if (flag !== null) return flag;
  return PERSONAL_SPACE_TITLES.has(item.title.normalize('NFC').toLowerCase());
}

/** Classes first, in Upskii's order, with the private space kept apart. */
export function groupUpskiiClasses(items: UpskiiContentItem[]) {
  const classes: UpskiiContentItem[] = [];
  const personal: UpskiiContentItem[] = [];
  for (const item of items)
    (isUpskiiPersonalSpace(item) ? personal : classes).push(item);
  return { classes, personal };
}

export type UpskiiItemGroup = {
  module: { id: string; title: string } | null;
  items: UpskiiContentItem[];
};

/**
 * Lessons or assessments by chapter, in the order each chapter first
 * appears. Items without a chapter close the list in one unnamed group.
 */
export function groupUpskiiItemsByModule(
  items: UpskiiContentItem[]
): UpskiiItemGroup[] {
  const groups = new Map<string, UpskiiItemGroup>();
  const loose: UpskiiContentItem[] = [];
  for (const item of items) {
    const module = readUpskiiDetails(item).module;
    if (!module) {
      loose.push(item);
      continue;
    }
    const group = groups.get(module.id);
    if (group) group.items.push(item);
    else groups.set(module.id, { module, items: [item] });
  }
  const ordered = [...groups.values()];
  if (loose.length) ordered.push({ module: null, items: loose });
  return ordered;
}

/** One or two letters that stand for a title on a cover without an image. */
export function upskiiMonogram(title: string) {
  const words = title
    .normalize('NFC')
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  const letters = words
    .slice(0, 2)
    .map((word) => Array.from(word.replace(/[^\p{L}\p{N}]/gu, ''))[0] ?? '')
    .join('');
  return letters.toLocaleUpperCase() || '·';
}

import { formatMessage, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';

export type EducationTab = 'overview' | 'courses' | 'library' | 'attempts';
export type EducationLibraryTab = 'quizzes' | 'quizSets' | 'flashcards';
export type EducationAttemptStatusFilter = 'all' | 'completed' | 'incomplete';

export interface EducationCourse {
  id: string;
  name: string;
  description?: string | null;
  modulesCount: number;
  certTemplate?: string | null;
  /** Known learner completion ratio (0..1); null/undefined hides the meter. */
  completionRatio?: number | null;
  /** True when course progress is loaded so course-scored practice is available. */
  canPractice?: boolean;
  pendingSync?: boolean;
  readonly [extra: string]: unknown;
}

export interface EducationQuizOption {
  id: string;
  value: string;
  isCorrect: boolean;
  explanation?: string | null;
}

export interface EducationQuiz {
  id: string;
  question: string;
  options: readonly EducationQuizOption[];
  pendingSync?: boolean;
  readonly [extra: string]: unknown;
}

export interface EducationQuizSet {
  id: string;
  name: string;
  pendingSync?: boolean;
  readonly [extra: string]: unknown;
}

export interface EducationFlashcard {
  id: string;
  front: string;
  back: string;
  pendingSync?: boolean;
  readonly [extra: string]: unknown;
}

export interface EducationAttemptSummary {
  id: string;
  learnerName?: string | null;
  setName?: string | null;
  completed: boolean;
  totalScore: number;
  durationSeconds: number;
  submittedAt?: string | null;
  completedAt?: string | null;
}

export interface EducationAttemptAnswerDetail {
  quizId: string;
  question?: string | null;
  selectedOptionId?: string | null;
  selectedOptionValue?: string | null;
  options: readonly EducationQuizOption[];
}

export interface EducationAttemptDetail {
  attempt: EducationAttemptSummary;
  answers: readonly EducationAttemptAnswerDetail[];
}

export interface EducationAttemptFilterSet {
  id: string;
  name: string;
}

export interface EducationQuizAnswer {
  quizId: string;
  optionId: string;
}

export interface EducationQuizSubmission {
  correctCount: number;
  questionCount: number;
}

export interface EducationCourseDraft {
  id?: string;
  name: string;
  description: string | null;
  readonly [extra: string]: unknown;
}

export interface EducationQuizSetDraft {
  id?: string;
  name: string;
  readonly [extra: string]: unknown;
}

export interface EducationFlashcardDraft {
  id?: string;
  front: string;
  back: string;
  readonly [extra: string]: unknown;
}

export interface EducationQuizOptionInput {
  id?: string;
  value: string;
  isCorrect: boolean;
  explanation: string | null;
}

export interface EducationQuizDraft {
  id?: string;
  question: string;
  options: readonly EducationQuizOptionInput[];
  readonly [extra: string]: unknown;
}

export const MAX_QUIZ_DURATION_SECONDS = 86400;

export function formatCountPlural(
  template: string,
  count: number,
  locale: Locale = 'en'
): string {
  return formatMessage(template, { count }, locale);
}

export function formatEducationCount(
  count: number,
  locale: Locale = 'en'
): string {
  try {
    return new Intl.NumberFormat(locale).format(count);
  } catch {
    return String(count);
  }
}

export function formatEducationScore(
  score: number,
  locale: Locale = 'en'
): string {
  try {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(score);
  } catch {
    return score.toFixed(1);
  }
}

export function formatAttemptDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${secs}s`;
}

/**
 * Learner attempts merge for both `'all'` and `'completed'` when no quiz set
 * filter is active.
 */
export function mergesLearnerAttempts(
  status: EducationAttemptStatusFilter,
  setId: string | null | undefined
): boolean {
  return (
    (status === 'all' || status === 'completed') &&
    (!setId || setId.length === 0)
  );
}

function attemptTimestamp(attempt: EducationAttemptSummary): number {
  const raw = attempt.submittedAt ?? attempt.completedAt;
  const parsed = parseTimestamp(raw);
  return parsed ? parsed.getTime() : 0;
}

/**
 * Merges learner and workspace attempts by id (workspace row wins on collision)
 * and sorts newest-first.
 */
export function combineAttempts(
  learner: readonly EducationAttemptSummary[],
  workspace: readonly EducationAttemptSummary[],
  take?: number
): readonly EducationAttemptSummary[] {
  const byId = new Map<string, EducationAttemptSummary>();
  for (const item of learner) byId.set(item.id, item);
  for (const item of workspace) byId.set(item.id, item);
  const sorted = Array.from(byId.values()).sort(
    (a, b) => attemptTimestamp(b) - attemptTimestamp(a)
  );
  return take !== undefined && sorted.length > take
    ? sorted.slice(0, take)
    : sorted;
}

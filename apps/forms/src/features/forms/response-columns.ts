import { isAnswerableQuestionType } from './block-utils';
import { normalizeMarkdownToText } from './content';
import type {
  FormDefinition,
  FormResponseAnswerRow,
  FormResponseRecord,
} from './types';

export interface FormResponseColumn {
  key: string;
  label: string;
}

const UNTITLED_QUESTION = 'Untitled question';
/**
 * Marks a column of answers that have no current question. Several questions
 * with the same title may share it, in no particular order.
 */
const UNMATCHED_SUFFIX = '(deleted or unmatched question, not aligned)';

export function responseQuestionLabel(title: string | null | undefined) {
  return normalizeMarkdownToText(title).trim() || UNTITLED_QUESTION;
}

/**
 * Makes repeated labels distinct ("Name", "Name (2)"). A generated label never
 * takes one that another column already has as its own title.
 */
export function uniqueLabels(labels: readonly string[]): string[] {
  const original = new Set(labels);
  const used = new Set<string>();

  return labels.map((label) => {
    let candidate = label;
    for (let count = 2; used.has(candidate); count += 1) {
      const next = `${label} (${count})`;
      candidate = original.has(next) ? label : next;
    }
    used.add(candidate);
    return candidate;
  });
}

/**
 * Keys one response's answers by question ID, so questions that share a title
 * stay separate. Answers whose question no longer exists are keyed by their
 * stored type and title. Repeats get their own key instead of replacing each
 * other, but nothing stored says which question each one belonged to.
 */
export function keyResponseAnswers<T>(
  rows: readonly FormResponseAnswerRow[],
  build: (row: FormResponseAnswerRow) => {
    question: { id: string; title: string } | undefined;
    answer: T;
  }
): Record<string, T & { label: string }> {
  const entries = rows.map((row) => ({ row, ...build(row) }));
  // Rows that still point at their question claim its column before rows that
  // were only matched to it by title.
  const isExact = (entry: (typeof entries)[number]) =>
    Boolean(entry.question && entry.row.question_id === entry.question.id);
  const ordered = [
    ...entries.filter(isExact),
    ...entries.filter((entry) => !isExact(entry)),
  ];
  const answers = new Map<string, T & { label: string }>();

  for (const { row, question, answer } of ordered) {
    const title = responseQuestionLabel(question?.title || row.question_title);
    const label = question ? title : `${title} ${UNMATCHED_SUFFIX}`;
    const base = question?.id ?? `removed:${row.question_type}:${title}`;
    let key = base;
    for (let count = 2; answers.has(key); count += 1) {
      key = `${base}#${count}`;
    }
    answers.set(key, { ...answer, label });
  }

  return Object.fromEntries(answers);
}

/**
 * One column per current question in form order, then the columns of answers
 * without one. Labels are unique.
 */
export function buildResponseColumns(
  form: FormDefinition,
  records: readonly FormResponseRecord[]
): FormResponseColumn[] {
  const labels = new Map<string, string>();

  for (const section of form.sections) {
    for (const question of section.questions) {
      if (isAnswerableQuestionType(question.type)) {
        labels.set(question.id, responseQuestionLabel(question.title));
      }
    }
  }
  for (const record of records) {
    for (const [key, answer] of Object.entries(record.answers)) {
      if (!labels.has(key)) labels.set(key, answer.label);
    }
  }

  const unique = uniqueLabels([...labels.values()]);
  return [...labels.keys()].map((key, index) => ({
    key,
    label: unique[index] ?? key,
  }));
}

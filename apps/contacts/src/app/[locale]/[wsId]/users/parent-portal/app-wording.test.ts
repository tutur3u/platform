import { describe, expect, it } from 'vitest';
import { strings } from '../../../../../../../easy-learning-center-react-native/src/l10n/strings';
import en from '../../../../../../messages/en.json';
import vi from '../../../../../../messages/vi.json';

/** Contacts wording, by the parent app's key for the same text. */
const pairs = {
  overallScore: 'records.overall_score',
  scoreTrend: 'records.score_trend',
  scoreUp: 'records.score_up',
  scoreDown: 'records.score_down',
  scoreSame: 'records.score_same',
  overview: 'records.overview',
  teacherComment: 'records.teacher_comment',
  attendance: 'records.attendance',
  attendedOf: 'records.attended_of',
  present: 'records.status.PRESENT',
  late: 'records.status.LATE',
  absent: 'records.status.ABSENT',
  lessons: 'records.lessons',
  lesson: 'records.untitled_lesson',
  lessonSummary: 'records.lesson_summary',
  noSummary: 'records.no_summary',
  lessonFeedback: 'records.lesson_feedback',
  noLessonFeedback: 'records.no_lesson_feedback',
  homework: 'records.homework',
  noHomework: 'records.no_homework',
  homeworkInstructions: 'records.what_to_do',
  homeworkDone: 'records.homework_done',
  done: 'records.done',
  notDone: 'records.not_done',
  notChecked: 'records.not_checked',
  notMarked: 'records.not_marked',
  marks: 'records.marks',
  test: 'records.test',
  invoice: 'invoice.unnamed_line',
  invoiceFor: 'invoice.for',
  invoiceClasses: 'invoice.classes',
  invoiceMonths: 'invoice.months',
  invoiceItems: 'invoice.items',
  subtotal: 'invoice.subtotal',
  discount: 'invoice.discount',
  rounding: 'invoice.rounding',
  total: 'invoice.total',
  amountPaid: 'invoice.paid',
  remaining: 'invoice.remaining',
  issued: 'invoice.issued',
  paidOn: 'invoice.paid_on',
  reference: 'invoice.reference',
  paid: 'invoice.status.paid',
  partial: 'invoice.status.partial',
  unpaid: 'invoice.status.unpaid',
  receiptTitle: 'receipt.title',
  student: 'receipt.student',
  receiptNote: 'receipt.note',
  announcement: 'messages.from_center',
} as const satisfies Partial<Record<keyof (typeof strings)['en'], string>>;

describe('staff preview wording', () => {
  it.each([
    ['en', en],
    ['vi', vi],
  ] as const)('matches the parent app in %s', (language, messages) => {
    const wording = (path: string) =>
      path
        .split('.')
        .reduce<unknown>(
          (part, key) => (part as Record<string, unknown>)[key],
          messages['parent-portal']
        );
    expect(
      Object.fromEntries(
        Object.entries(pairs).map(([key, path]) => [key, wording(path)])
      )
    ).toEqual(
      Object.fromEntries(
        Object.keys(pairs).map((key) => [
          key,
          strings[language][key as keyof typeof pairs],
        ])
      )
    );
  });
});

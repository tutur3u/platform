import { z } from 'zod';

/**
 * Published reports of one child, as private.read_partner_parent_reports
 * returns them. Strict on purpose: a column added in SQL never reaches a
 * family before it is reviewed here.
 */
const date = z.iso.date();
const text = z.string().nullable();
const count = z.number().int().min(0);
const child = z.strictObject({ id: z.uuid(), name: text });

const summary = {
  id: z.uuid(),
  title: z.string().min(1),
  className: text,
  periodStart: date,
  periodEnd: date,
  summary: text,
  score: text,
  feedback: text,
  publishedAt: z.iso.datetime({ offset: true }),
  /** Null when the report was published without attendance. */
  attendance: z
    .strictObject({ present: count, late: count, absent: count })
    .nullable(),
};

export const reportMark = z.strictObject({
  kind: z.enum(['test', 'mark']),
  name: z.string(),
  value: z.string(),
  unit: text,
  date,
  /** The comment on this mark, while staff share it with this parent. */
  feedback: text,
});

/** One lesson of a report, or a daily report of its own. */
export const reportLesson = z.strictObject({
  date,
  title: text,
  summary: text,
  status: z.enum(['PRESENT', 'LATE', 'ABSENT']).nullable(),
  feedback: text,
  homework: z.array(
    z.strictObject({
      title: z.string(),
      description: text,
      /** Null until a teacher has checked the item. */
      completed: z.boolean().nullable(),
      score: text,
      /** Null when the item is not marked. */
      maxScore: text,
    })
  ),
  /** The lesson's single tick; a daily report always has it. */
  homeworkCompleted: z.boolean().nullable(),
});

/** The class records of a report. Staff preview the same shape. */
export const reportRecords = z.strictObject({
  lessons: z.array(reportLesson).max(100),
  /** Null when the publisher could not see scores. */
  marks: z.array(reportMark).max(100).nullable(),
});

const list = z.strictObject({
  child,
  reports: z.array(z.strictObject(summary)).max(50),
});
const single = z.strictObject({
  child,
  report: z
    .strictObject({ ...summary, records: reportRecords.nullable() })
    .nullable(),
});
const missing = z.strictObject({ child: z.null() });
const dailyList = z.strictObject({
  child,
  daily: z
    .array(
      z.strictObject({
        id: z.uuid(),
        className: text,
        publishedAt: z.iso.datetime({ offset: true }),
        lesson: reportLesson,
      })
    )
    .max(60),
});

/** The child's daily reports, as private.read_partner_parent_daily returns them. */
export function parseParentDaily(data: unknown, childId: string) {
  if (missing.safeParse(data).success) return null;
  const body = dailyList.parse(data);
  if (body.child.id !== childId) throw new Error('parent_daily_child');
  return body.daily;
}

/**
 * The body to send, `null` when the child or report is not readable by this
 * parent. Throws when the data does not match the contract.
 */
export function parseParentReports(
  data: unknown,
  childId: string,
  reportId?: string
) {
  if (missing.safeParse(data).success) return null;
  const body = reportId ? single.parse(data) : list.parse(data);
  if (body.child.id !== childId) throw new Error('parent_report_child');
  if ('report' in body) {
    if (body.report === null) return null;
    if (body.report.id !== reportId) throw new Error('parent_report_id');
  }
  return body;
}

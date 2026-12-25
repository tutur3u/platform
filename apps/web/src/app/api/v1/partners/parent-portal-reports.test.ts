import { describe, expect, it } from 'vitest';
import { parseParentReports } from './parent-portal-reports';

const childId = '01000000-0000-4000-8000-000000000002';
const reportId = '01000000-0000-4000-8000-000000000003';
const child = { id: childId, name: 'Sam' };
const summary = {
  id: reportId,
  title: 'November',
  className: 'English A2',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  summary: 'Great month',
  score: '8.5',
  feedback: 'Read daily',
  publishedAt: '2026-12-01T00:00:00+00:00',
  attendance: { present: 1, late: 1, absent: 0 },
};
const records = {
  lessons: [
    {
      date: '2026-11-03',
      title: 'Unit 5',
      summary: 'We talked about travel',
      status: 'PRESENT',
      feedback: 'Speaks up more',
      homework: [
        {
          title: 'Workbook',
          description: null,
          completed: true,
          score: '8',
          maxScore: '10',
        },
      ],
      homeworkCompleted: null,
    },
  ],
  marks: [
    {
      kind: 'test',
      name: 'Quiz',
      value: '9',
      unit: null,
      date: '2026-11-08',
      feedback: 'Check your spelling',
    },
  ],
};

describe('parent report contract', () => {
  it('passes a list and one report through unchanged', () => {
    const list = { child, reports: [summary] };
    expect(parseParentReports(list, childId)).toEqual(list);
    const single = { child, report: { ...summary, records } };
    expect(parseParentReports(single, childId, reportId)).toEqual(single);
    const bare = {
      child,
      report: { ...summary, attendance: null, records: null },
    };
    expect(parseParentReports(bare, childId, reportId)).toEqual(bare);
  });

  it('treats an unreadable child or report as not found', () => {
    expect(parseParentReports({ child: null }, childId)).toBeNull();
    expect(
      parseParentReports({ child, report: null }, childId, reportId)
    ).toBeNull();
  });

  it.each([
    ['another child', { child: { ...child, id: reportId }, reports: [] }],
    ['an unreviewed field', { child, reports: [{ ...summary, note: 'x' }] }],
    ['no data', null],
  ])('refuses %s', (_name, data) => {
    expect(() => parseParentReports(data, childId)).toThrow();
  });

  it('refuses staff notes inside class records and a different report', () => {
    const noted = {
      ...records,
      lessons: [{ ...records.lessons[0], notes: 'internal' }],
    };
    expect(() =>
      parseParentReports(
        { child, report: { ...summary, records: noted } },
        childId,
        reportId
      )
    ).toThrow();
    expect(() =>
      parseParentReports(
        { child, report: { ...summary, records } },
        childId,
        childId
      )
    ).toThrow('parent_report_id');
  });
});

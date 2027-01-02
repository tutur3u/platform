// Synthetic family shared with the offline screen tests.
import type { ParentUser } from '../auth/auth-service';

export const childA = '00000000-0000-4000-8000-000000000001';
export const childB = '00000000-0000-4000-8000-000000000011';
export const parent: ParentUser = {
  id: 'parent-1',
  email: 'parent@example.test',
};

export const invoiceId = '00000000-0000-4000-8000-000000000003';
export const gradeId = '00000000-0000-4000-8000-000000000002';

const nameOf = (id: string) => (id === childA ? 'Sam' : 'Lee');

export const childrenJson = (ids = [childA, childB]) => ({
  children: ids.map((id) => ({ id, name: nameOf(id) })),
});

export function detailJson(id: string, { empty = false } = {}) {
  const results = [
    {
      id: gradeId,
      title: id === childA ? 'Reading' : 'Speaking',
      result: null as string | null,
      grade: '8/10' as string | null,
      feedback: 'Good progress.' as string | null,
      publishedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: '00000000-0000-4000-8000-000000000004',
      title: 'Writing',
      result: null,
      grade: null,
      feedback: null,
      publishedAt: '2025-12-01T00:00:00+07:00',
    },
  ];
  const invoices = [
    {
      id: invoiceId,
      amount: '150000',
      paidAmount: '50000',
      currency: 'VND',
      publishedAt: '2026-01-02T00:00:00Z',
    },
  ];
  return {
    child: { id, name: nameOf(id) },
    results: empty ? [] : results,
    invoices: empty ? [] : invoices,
  };
}

export const reportId = '00000000-0000-4000-8000-000000000021';
export const olderReportId = '00000000-0000-4000-8000-000000000022';

export function reportsJson(id: string, { empty = false } = {}) {
  const report = {
    id: reportId,
    title: 'December report',
    className: id === childA ? 'Reading' : 'Speaking',
    periodStart: '2025-12-01',
    periodEnd: '2025-12-31',
    summary: 'Reads with confidence.' as string | null,
    score: '85' as string | null,
    feedback: 'Keep practising aloud.' as string | null,
    publishedAt: '2026-01-01T00:00:00Z',
    attendance: { present: 1, late: 1, absent: 1 } as object | null,
  };
  const older = {
    ...report,
    id: olderReportId,
    title: 'November report',
    periodStart: '2025-11-01',
    periodEnd: '2025-11-30',
    score: '80',
    attendance: { present: 4, late: 0, absent: 0 },
  };
  return {
    child: { id, name: nameOf(id) },
    reports: empty ? [] : [report, older],
    daily: empty ? [] : [dailyJson(), olderDailyJson()],
  };
}

export const lessonJson = (change: object = {}) => ({
  date: '2025-12-03',
  title: 'Unit 2' as string | null,
  summary: null as string | null,
  status: 'PRESENT' as string | null,
  feedback: null as string | null,
  homework: [] as object[],
  homeworkCompleted: null as boolean | null,
  ...change,
});

export const dailyId = '00000000-0000-4000-8000-000000000031';
export const handInDailyId = '00000000-0000-4000-8000-000000000035';
export const olderDailyId = '00000000-0000-4000-8000-000000000032';

export const dailyJson = (lesson: object = {}) => ({
  id: dailyId,
  className: 'Reading',
  publishedAt: '2025-12-18T02:00:00Z',
  lesson: lessonJson({
    date: '2025-12-17',
    title: 'Unit 3 · Animals',
    summary: 'Read a story about a farm.',
    status: null,
    feedback: 'Asked good questions.',
    homework: [
      {
        title: 'Workbook page 12',
        description: 'Exercises 1 to 4.',
        completed: true,
        score: '9',
        maxScore: '10',
      },
    ],
    homeworkCompleted: true,
    ...lesson,
  }),
});

const olderDailyJson = () => ({
  ...dailyJson({
    date: '2025-12-10',
    title: null,
    feedback: null,
    homework: [],
    homeworkCompleted: false,
  }),
  id: olderDailyId,
});

export const recordsJson = () => ({
  lessons: [
    lessonJson({
      date: '2025-12-17',
      title: 'Unit 3 · Animals',
      summary: 'Read a story about a farm.',
      status: 'LATE',
      feedback: 'Asked good questions.',
      homework: [
        {
          title: 'Workbook page 12',
          description: 'Exercises 1 to 4.',
          completed: true,
          score: '8',
          maxScore: '10',
        },
        {
          title: 'Spelling list',
          description: null,
          completed: false,
          score: null,
          maxScore: null,
        },
      ],
      homeworkCompleted: false,
    }),
    lessonJson({
      date: '2025-12-10',
      title: null,
      status: 'ABSENT',
      homeworkCompleted: true,
    }),
    lessonJson(),
  ],
  marks: [
    {
      kind: 'test',
      name: 'Mid-term',
      value: '9',
      unit: '/10',
      date: '2025-12-17',
      feedback: 'Careful with spelling.' as string | null,
    },
  ] as object[] | null,
});

export function reportJson(
  id: string,
  change: object = {},
  records: object | null = recordsJson()
) {
  const { child, reports } = reportsJson(id);
  return { child, report: { ...reports[0], ...change, records } };
}

export const questionIds = {
  write: '00000000-0000-4000-8000-000000000051',
  speak: '00000000-0000-4000-8000-000000000052',
};

/** A class day whose homework is handed in through the app. */
export const handInDailyJson = (more: object = {}) => ({
  ...dailyJson({
    title: 'Unit 4',
    homework: ['Write', 'Speak'].map((title) => ({
      title,
      description: null,
      completed: null,
      score: null,
      maxScore: null,
    })),
    homeworkCompleted: null,
  }),
  id: handInDailyId,
  more: {
    handIn: true,
    deadline: '2026-01-05T13:00:00Z',
    submittedAt: null as string | null,
    ...more,
  },
});

export const classDayJson = (change: object = {}) => ({
  day: {
    id: handInDailyId,
    content: null as object | null,
    note: { text: 'Write neatly.', content: null } as object | null,
    deadline: '2026-01-05T13:00:00Z' as string | null,
    homework: [
      {
        id: questionIds.write,
        title: 'Write',
        description: 'Page 3',
        content: null,
        handIn: { image: { min: 1, max: 2 } } as object | null,
      },
      {
        id: questionIds.speak,
        title: 'Speak',
        description: null,
        content: null,
        handIn: {
          audio: { min: 0, max: 1 },
          text: { required: true },
        } as object | null,
      },
    ],
    media: [] as object[],
    version: 0,
    draft: null as object | null,
    answers: null as object | null,
    submittedAt: null as string | null,
    files: [] as object[],
    ...change,
  },
});

/** What the partly paid invoice in `detailJson` is for. */
export function invoiceJson(id: string, change: object = {}) {
  const { child, invoices } = detailJson(id);
  return {
    child,
    invoice: {
      ...invoices[0],
      reference: '00000000-0000-4000-8000-000000000033',
      description: 'January tuition' as string | null,
      issuedAt: '2026-01-01T20:00:00Z',
      paidAt: null as string | null,
      months: ['2026-01-01', '2026-02-01'],
      classes: ['Reading'],
      lines: [
        {
          name: 'Tuition' as string | null,
          unit: 'month' as string | null,
          quantity: '2',
          price: '80000',
          total: '160000',
        },
      ],
      discount: '10000.5',
      rounding: '0.5',
      center: {
        name: 'EASY' as string | null,
        address: '1 Sample Street' as string | null,
        phone: null as string | null,
      },
      ...change,
    },
  };
}

export const noticeIds = {
  report: '00000000-0000-4000-8000-000000000041',
  grade: '00000000-0000-4000-8000-000000000042',
  invoice: '00000000-0000-4000-8000-000000000043',
  announcement: '00000000-0000-4000-8000-000000000044',
};

export function noticesJson() {
  const item = {
    createdAt: '2026-01-02T00:00:00Z',
    read: false,
    updated: false,
    childId: childA,
    childName: 'Sam',
    count: 1,
    title: null as string | null,
    amount: null as string | null,
    currency: null as string | null,
  };
  return {
    notices: [
      {
        id: noticeIds.announcement,
        createdAt: '2026-01-03T00:00:00Z',
        read: false,
        kind: 'announcement',
        title: 'Holiday',
        body: 'The center is closed on Friday.',
      },
      {
        ...item,
        id: noticeIds.report,
        kind: 'report',
        itemId: reportId,
        title: 'December report',
      },
      {
        ...item,
        id: noticeIds.grade,
        kind: 'grade',
        updated: true,
        count: 2,
        itemId: null,
      },
      {
        ...item,
        id: noticeIds.invoice,
        read: true,
        kind: 'invoice',
        itemId: invoiceId,
        amount: '150000',
        currency: 'VND',
      },
    ] as object[],
  };
}

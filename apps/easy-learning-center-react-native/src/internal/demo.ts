// The made-up family shown by the offline demo, in the app's language. The
// screen tests keep their own data in family.ts, including awkward values.
import type { Language } from '../l10n/strings';
import {
  childA,
  childB,
  dailyId,
  gradeId,
  handInDailyId,
  invoiceId,
  noticeIds,
  olderDailyId,
  olderReportId,
  questionIds,
  reportId,
} from './family';

const copy = {
  en: {
    reading: {
      name: 'Reading',
      summary: 'Reads with confidence.',
      feedback: 'Keep practising aloud.',
      lesson: 'Read a story about a farm.',
      homework: 'Workbook page 12',
      exercise: 'Exercises 1 to 4.',
      list: 'Spelling list',
      mark: 'Careful with spelling.',
    },
    speaking: {
      name: 'Speaking',
      summary: 'Speaks with confidence.',
      feedback: 'Keep practising full sentences.',
      lesson: 'Talked about animals on a farm.',
      homework: 'Describe your favourite animal',
      exercise: 'Say four full sentences.',
      list: 'New animal words',
      mark: 'Speak a little louder.',
    },
    writing: 'Writing',
    progress: 'Good progress.',
    december: 'December report',
    november: 'November report',
    unitTwo: 'Unit 2',
    unitThree: 'Unit 3 · Animals',
    unitFour: 'Unit 4 · My weekend',
    weekend: 'Talked about what we do at the weekend.',
    note: 'Write neatly, then read it aloud once before recording.',
    write: 'Write about your weekend',
    writeHow: 'Five sentences in your notebook. Take a photo of the page.',
    speak: 'Tell us about it',
    speakHow: 'Record yourself for about one minute.',
    question: 'Asked good questions.',
    midterm: 'Mid-term',
    tuition: 'January and February tuition',
    line: 'Tuition',
    unit: 'months',
    address: '1 Sample Street',
    holiday: 'Holiday',
    closed: 'The center is closed on Friday.',
    before: 'Before the holiday',
    bring: ['Bring home the reading book', 'Finish Unit 3'],
  },
  vi: {
    reading: {
      name: 'Luyện đọc',
      summary: 'Con đọc tự tin.',
      feedback: 'Con tiếp tục luyện đọc to nhé.',
      lesson: 'Đọc một câu chuyện về nông trại.',
      homework: 'Sách bài tập trang 12',
      exercise: 'Làm bài 1 đến bài 4.',
      list: 'Luyện viết chính tả từ mới',
      mark: 'Con chú ý lỗi chính tả.',
    },
    speaking: {
      name: 'Luyện nói',
      summary: 'Con nói tự tin.',
      feedback: 'Con tiếp tục luyện nói cả câu nhé.',
      lesson: 'Nói về các con vật ở nông trại.',
      homework: 'Kể về con vật con yêu thích',
      exercise: 'Nói 4 câu hoàn chỉnh.',
      list: 'Từ vựng về động vật',
      mark: 'Con nói to hơn một chút nhé.',
    },
    writing: 'Luyện viết',
    progress: 'Con có nhiều tiến bộ.',
    december: 'Báo cáo tháng 12',
    november: 'Báo cáo tháng 11',
    unitTwo: 'Unit 2',
    unitThree: 'Unit 3 · Động vật',
    unitFour: 'Unit 4 · Cuối tuần của em',
    weekend: 'Nói về những việc con làm vào cuối tuần.',
    note: 'Con viết cẩn thận, rồi đọc to một lần trước khi ghi âm nhé.',
    write: 'Viết về cuối tuần của con',
    writeHow: 'Viết 5 câu vào vở rồi chụp lại trang vở.',
    speak: 'Kể lại cuối tuần của con',
    speakHow: 'Ghi âm con kể trong khoảng một phút.',
    question: 'Con đặt câu hỏi hay.',
    midterm: 'Kiểm tra giữa kỳ',
    tuition: 'Học phí tháng 1 và tháng 2',
    line: 'Học phí',
    unit: 'tháng',
    address: 'Số 1 Đường Mẫu',
    holiday: 'Thông báo nghỉ lễ',
    closed: 'Kính gửi Quý phụ huynh, trung tâm nghỉ học vào thứ Sáu.',
    before: 'Trước kỳ nghỉ',
    bring: ['Con mang sách đọc về nhà', 'Con làm xong Unit 3'],
  },
} satisfies Record<Language, object>;

const profile = (id: string, language: Language) => {
  const text = copy[language];
  return {
    text,
    subject: id === childA ? text.reading : text.speaking,
    child: { id, name: id === childA ? 'Sam' : 'Lee' },
  };
};

// Sam has paid in full; Lee has paid part.
const payment = (id: string) => ({
  amount: '1500000',
  paidAmount: id === childA ? '1500000' : '500000',
  currency: 'VND',
  publishedAt: '2026-12-28T02:00:00Z',
});

export const demoChildren = () => ({
  children: [childA, childB].map((id) => profile(id, 'en').child),
});

export function demoDetail(id: string, language: Language) {
  const { child, subject, text } = profile(id, language);
  return {
    child,
    results: [
      {
        id: gradeId,
        title: subject.name,
        result: null,
        grade: '8/10',
        feedback: text.progress,
        publishedAt: '2026-12-28T02:00:00Z',
      },
      {
        id: '00000000-0000-4000-8000-000000000004',
        title: text.writing,
        result: null,
        grade: null,
        feedback: null,
        publishedAt: '2026-12-01T00:00:00+07:00',
      },
    ],
    invoices: [{ id: invoiceId, ...payment(id) }],
  };
}

export function demoReports(id: string, language: Language) {
  const { child, subject, text } = profile(id, language);
  const report = {
    id: reportId,
    title: text.december,
    className: subject.name,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    summary: subject.summary,
    score: '85',
    feedback: subject.feedback,
    publishedAt: '2026-12-28T02:00:00Z',
    attendance: { present: 1, late: 1, absent: 1 },
  };
  const older = {
    ...report,
    id: olderReportId,
    title: text.november,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    score: '80',
    publishedAt: '2026-12-01T02:00:00Z',
    attendance: { present: 4, late: 0, absent: 0 },
  };
  return { child, reports: [report, older], daily: demoDaily(id, language) };
}

/** Class days, which carry no attendance. */
function demoDaily(id: string, language: Language) {
  const { subject, text } = profile(id, language);
  const unchecked = {
    description: null,
    completed: null,
    score: null,
    maxScore: null,
  };
  return [
    lesson('2026-12-30', {
      title: text.unitFour,
      summary: text.weekend,
      status: null,
      homework: [
        { ...unchecked, title: text.write },
        { ...unchecked, title: text.speak },
      ],
    }),
    lesson('2026-12-28', {
      title: text.unitThree,
      summary: subject.lesson,
      status: null,
      feedback: text.question,
      homework: [
        {
          title: subject.homework,
          description: subject.exercise,
          completed: true,
          score: '9',
          maxScore: '10',
        },
        {
          title: subject.list,
          description: null,
          completed: true,
          score: null,
          maxScore: null,
        },
      ],
      homeworkCompleted: true,
    }),
    lesson('2026-12-24', {
      title: text.unitTwo,
      status: null,
      feedback: text.progress,
      homeworkCompleted: true,
    }),
  ].map((day, index) => ({
    id: [handInDailyId, dailyId, olderDailyId][index],
    className: subject.name,
    publishedAt: `${day.date}T11:00:00Z`,
    lesson: day,
    ...(index === 0 && {
      more: { handIn: true, deadline: DUE, submittedAt: null },
    }),
  }));
}

const DUE = '2027-01-04T13:00:00Z';

/** The homework of the newest class day, which nothing was handed in for. */
export function demoClassDay(language: Language) {
  const text = copy[language];
  const question = { content: null };
  return {
    day: {
      id: handInDailyId,
      content: null,
      note: { text: text.note, content: null },
      deadline: DUE,
      homework: [
        {
          ...question,
          id: questionIds.write,
          title: text.write,
          description: text.writeHow,
          handIn: { image: { min: 1, max: 3 } },
        },
        {
          ...question,
          id: questionIds.speak,
          title: text.speak,
          description: text.speakHow,
          handIn: { audio: { min: 1, max: 1 }, text: { required: false } },
        },
      ],
      media: [],
      version: 0,
      draft: null,
      answers: null,
      submittedAt: null,
      files: [],
    },
  };
}

const lesson = (date: string, change: object) => ({
  date,
  title: null,
  summary: null,
  status: 'PRESENT',
  feedback: null,
  homework: [],
  homeworkCompleted: null,
  ...change,
});

/** Only the December report has lessons and marks. */
export function demoRecords(id: string, language: Language) {
  const { subject, text } = profile(id, language);
  return {
    lessons: [
      lesson('2026-12-17', {
        title: text.unitThree,
        summary: subject.lesson,
        status: 'LATE',
        feedback: text.question,
        homework: [
          {
            title: subject.homework,
            description: subject.exercise,
            completed: true,
            score: '8',
            maxScore: '10',
          },
          {
            title: subject.list,
            description: null,
            completed: false,
            score: null,
            maxScore: null,
          },
        ],
        homeworkCompleted: false,
      }),
      lesson('2026-12-10', { status: 'ABSENT', homeworkCompleted: true }),
      lesson('2026-12-03', { title: text.unitTwo }),
    ],
    marks: [
      {
        kind: 'test',
        name: text.midterm,
        value: '9',
        unit: '/10',
        date: '2026-12-17',
        feedback: subject.mark,
      },
    ],
  };
}

export function demoInvoice(id: string, language: Language) {
  const { child, subject, text } = profile(id, language);
  return {
    child,
    invoice: {
      id: invoiceId,
      ...payment(id),
      reference: '00000000-0000-4000-8000-000000000033',
      description: text.tuition,
      issuedAt: '2026-12-28T02:00:00Z',
      paidAt: id === childA ? '2026-12-28T03:00:00Z' : null,
      months: ['2027-01-01', '2027-02-01'],
      classes: [subject.name],
      lines: [
        {
          name: text.line,
          unit: text.unit,
          quantity: '2',
          price: '800000',
          total: '1600000',
        },
      ],
      discount: '100000',
      rounding: '0',
      center: { name: 'EASY', address: text.address, phone: null },
    },
  };
}

const messageWords = (text: {
  closed: string;
  before: string;
  bring: string[];
}) =>
  [text.closed, text.before, ...text.bring.map((item) => `• ${item}`)].join(
    '\n'
  );

export function demoMessage(language: Language) {
  const { text } = profile(childA, language);
  const words = (value: string, bold = false) => [
    { type: 'text', text: value, ...(bold && { marks: [{ type: 'bold' }] }) },
  ];
  return {
    message: {
      id: noticeIds.announcement,
      createdAt: '2026-12-28T03:00:00Z',
      title: text.holiday,
      body: messageWords(text),
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: words(text.closed, true) },
          {
            type: 'heading',
            attrs: { level: 2 },
            content: words(text.before),
          },
          {
            type: 'bulletList',
            content: text.bring.map((item) => ({
              type: 'listItem',
              content: [{ type: 'paragraph', content: words(item) }],
            })),
          },
        ],
      },
      media: [],
    },
  };
}

export function demoNotices(language: Language) {
  const { text, child } = profile(childA, language);
  const item = {
    createdAt: '2026-12-28T02:00:00Z',
    read: false,
    updated: false,
    childId: child.id,
    childName: child.name,
    count: 1,
    title: null,
    amount: null,
    currency: null,
  };
  return {
    notices: [
      {
        id: noticeIds.announcement,
        createdAt: '2026-12-28T03:00:00Z',
        read: false,
        kind: 'announcement',
        title: text.holiday,
        body: messageWords(text),
        rich: true,
      },
      {
        ...item,
        id: noticeIds.report,
        kind: 'report',
        itemId: reportId,
        title: text.december,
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
        amount: payment(childA).amount,
        currency: 'VND',
      },
    ],
  };
}

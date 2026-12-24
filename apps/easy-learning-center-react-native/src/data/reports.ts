import {
  type Child,
  FormatError,
  isRecord,
  type Json,
  optionalString,
  parseChild,
  requireDate,
  requireList,
  requireString,
} from './models';

/** A calendar day, `YYYY-MM-DD`. Never converted between time zones. */
export type Day = string;

export type AttendanceStatus = 'PRESENT' | 'LATE' | 'ABSENT';
export type Attendance = { present: number; late: number; absent: number };

export type ReportSummary = {
  id: string;
  title: string;
  className: string | null;
  periodStart: Day;
  periodEnd: Day;
  summary: string | null;
  score: string | null;
  feedback: string | null;
  publishedAt: Date;
  /** Null when the centre published the report without class records. */
  attendance: Attendance | null;
};

export type Lesson = {
  date: Day;
  title: string | null;
  summary: string | null;
  status: AttendanceStatus | null;
  /** The teacher's words about this child in this lesson. */
  feedback: string | null;
  homework: Homework[];
  /** The lesson's one tick, for homework without listed items. */
  homeworkCompleted: boolean | null;
};
export type Homework = {
  title: string;
  description: string | null;
  /** Null until a teacher has checked it. */
  completed: boolean | null;
  score: string | null;
  /** Null when the item is not marked. */
  maxScore: string | null;
};
export type Mark = {
  kind: 'test' | 'mark';
  name: string;
  value: string;
  unit: string | null;
  date: Day;
  feedback: string | null;
};

export type ReportRecords = {
  lessons: Lesson[];
  /** Null when marks were not shared with this report. */
  marks: Mark[] | null;
};

export type Report = ReportSummary & { records: ReportRecords | null };

const attendanceStatuses = ['PRESENT', 'LATE', 'ABSENT'] as const;

const day = /^\d{4}-\d{2}-\d{2}$/;

export function requireDay(json: Json, key: string): Day {
  const value = requireString(json, key);
  if (!day.test(value) || Number.isNaN(Date.parse(value))) {
    throw new FormatError(key);
  }
  return value;
}

function oneOf<T extends string>(
  json: Json,
  key: string,
  allowed: readonly T[]
): T {
  const value = json[key];
  const match = allowed.find((option) => option === value);
  if (match === undefined) throw new FormatError(key);
  return match;
}

function parseAttendance(json: Json): Attendance | null {
  const value = json.attendance;
  if (value === null) return null;
  if (!isRecord(value)) throw new FormatError('attendance');
  const count = (key: string) => {
    const number = value[key];
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 0) {
      throw new FormatError(key);
    }
    return number;
  };
  return {
    present: count('present'),
    late: count('late'),
    absent: count('absent'),
  };
}

const parseSummary = (json: Json): ReportSummary => ({
  id: requireString(json, 'id'),
  title: requireString(json, 'title'),
  className: optionalString(json, 'className'),
  periodStart: requireDay(json, 'periodStart'),
  periodEnd: requireDay(json, 'periodEnd'),
  summary: optionalString(json, 'summary'),
  score: optionalString(json, 'score'),
  feedback: optionalString(json, 'feedback'),
  publishedAt: requireDate(json, 'publishedAt'),
  attendance: parseAttendance(json),
});

function optionalBoolean(json: Json, key: string): boolean | null {
  const value = json[key];
  if (value !== null && typeof value !== 'boolean') throw new FormatError(key);
  return value;
}

const parseHomework = (json: Json): Homework => ({
  title: requireString(json, 'title'),
  description: optionalString(json, 'description'),
  completed: optionalBoolean(json, 'completed'),
  score: optionalString(json, 'score'),
  maxScore: optionalString(json, 'maxScore'),
});

const parseRecords = (json: Json): ReportRecords => ({
  lessons: requireList(json, 'lessons').map((lesson) => ({
    date: requireDay(lesson, 'date'),
    title: optionalString(lesson, 'title'),
    summary: optionalString(lesson, 'summary'),
    status:
      lesson.status === null
        ? null
        : oneOf(lesson, 'status', attendanceStatuses),
    feedback: optionalString(lesson, 'feedback'),
    homework: requireList(lesson, 'homework').map(parseHomework),
    homeworkCompleted: optionalBoolean(lesson, 'homeworkCompleted'),
  })),
  marks:
    json.marks === null
      ? null
      : requireList(json, 'marks').map((mark) => ({
          kind: oneOf(mark, 'kind', ['test', 'mark']),
          name: requireString(mark, 'name'),
          value: requireString(mark, 'value'),
          unit: optionalString(mark, 'unit'),
          date: requireDay(mark, 'date'),
          feedback: optionalString(mark, 'feedback'),
        })),
});

export function parseReports(json: Json): {
  child: Child;
  reports: ReportSummary[];
} {
  if (!isRecord(json.child)) throw new FormatError('child');
  return {
    child: parseChild(json.child),
    reports: requireList(json, 'reports').map(parseSummary),
  };
}

export function parseReport(json: Json): { child: Child; report: Report } {
  if (!isRecord(json.child)) throw new FormatError('child');
  if (!isRecord(json.report)) throw new FormatError('report');
  const { records } = json.report;
  if (records !== null && !isRecord(records)) throw new FormatError('records');
  return {
    child: parseChild(json.child),
    report: {
      ...parseSummary(json.report),
      records: records && parseRecords(records),
    },
  };
}

/** Where the parent is inside an open report. */
export type Place = {
  lesson: Lesson;
  /** An item of the lesson's homework. */
  homework: Homework | null;
};

/** The same place in a newer copy of the report, as far as it still exists. */
export function findPlace(
  before: Report,
  place: Place,
  after: Report
): Place | null {
  const lesson = findAgain(
    before.records?.lessons ?? [],
    place.lesson,
    after.records?.lessons ?? [],
    (a, b) => a.date === b.date && a.title === b.title
  );
  if (!lesson) return null;
  const { homework } = place;
  return {
    lesson,
    homework:
      homework &&
      findAgain(
        place.lesson.homework,
        homework,
        lesson.homework,
        (a, b) => a.title === b.title
      ),
  };
}

/** Records carry no IDs, so twins such as two untitled lessons go by order. */
function findAgain<T>(
  before: readonly T[],
  item: T,
  after: readonly T[],
  same: (a: T, b: T) => boolean
): T | null {
  const rank = before.filter((other) => same(other, item)).indexOf(item);
  return after.filter((other) => same(other, item))[rank] ?? null;
}

const numeric = (score: string | null) =>
  score !== null && /^-?\d+(\.\d+)?$/.test(score) ? Number(score) : null;

/** The same class's scored reports up to this one, oldest first. */
export function scoreHistory(
  reports: readonly ReportSummary[],
  report: ReportSummary
): { report: ReportSummary; score: number }[] {
  return reports
    .filter(
      (other) =>
        other.className === report.className &&
        other.periodStart <= report.periodStart
    )
    .flatMap((other) => {
      const score = numeric(other.score);
      return score === null ? [] : [{ report: other, score }];
    })
    .sort((a, b) => a.report.periodStart.localeCompare(b.report.periodStart));
}

/** Change from the same class's previous scored report, one decimal. */
export function scoreChange(
  reports: readonly ReportSummary[],
  report: ReportSummary
): { from: ReportSummary; by: number } | null {
  const now = numeric(report.score);
  const before = scoreHistory(reports, report)
    .filter((entry) => entry.report.periodStart < report.periodStart)
    .at(-1);
  if (now === null || !before) return null;
  return {
    from: before.report,
    by: Math.round((now - before.score) * 10) / 10,
  };
}

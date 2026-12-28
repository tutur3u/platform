import type {
  InternalApiQuery,
  TutoringDetailedExportRow,
  TutoringPayrollExportRow,
} from '@tuturuuu/internal-api';
import { exportTutoringSessions } from '@tuturuuu/internal-api';
import { XLSX } from '@tuturuuu/ui/xlsx';
import {
  escapeSpreadsheetFormula,
  escapeSpreadsheetMatrix,
} from '@tuturuuu/utils/csv-safe';
import { rowsToCsvBlob, rowsToWorkbook } from '@/lib/spreadsheet-export';

import { toIsoDate } from './tutoring-filters';
import {
  loadSupportPage,
  loadSupportRoster,
  type SupportRow,
} from './tutoring-support';

export type TutoringExportFormat =
  | 'detailed-csv'
  | 'detailed-xlsx'
  | 'payroll-csv'
  | 'payroll-xlsx';

/** Red Student font. Excel stores the color as alpha plus RGB. */
const STUDENT_ATTENTION_ARGB = 'FFFF0000';

const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

const DETAILED_HEADERS = [
  'AttendanceStatus',
  'Campus',
  'Content',
  'Date',
  'DurationMinutes',
  'Group',
  'ReasonType',
  'Student',
  'Teacher',
  'Time',
] as const;

type DetailedHeader = (typeof DETAILED_HEADERS)[number];

type DetailedDisplayRow = Record<DetailedHeader, string | number>;

function downloadBlob(blob: Blob, filename: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function detailedDisplayRow(
  row: TutoringDetailedExportRow
): DetailedDisplayRow {
  return {
    AttendanceStatus: row.attendance_status,
    Campus: row.campus ?? '',
    Content: row.content,
    Date: row.date,
    DurationMinutes: row.duration_minutes,
    Group: row.group_name,
    ReasonType: row.reason_type,
    Student: row.student_name,
    Teacher: row.teacher_name,
    Time: row.time,
  };
}

export function toDetailedExportRows(rows: TutoringDetailedExportRow[]) {
  return rows.map(detailedDisplayRow);
}

export function detailedStudentNeedsAttention(row: TutoringDetailedExportRow) {
  const hasScheduledTime = CLOCK_TIME.test(row.time.trim());
  return row.teacher_user_id === null || !hasScheduledTime;
}

// Session content and learner names are operator-supplied, so every CSV and
// XLSX writer escapes text a spreadsheet would run as a formula, including a
// formula that continues onto further lines.
function writeCsv(rows: object[], filename: string) {
  downloadBlob(rowsToCsvBlob(rows), filename);
}

export function toPayrollExportRows(rows: TutoringPayrollExportRow[]) {
  return rows.map((row) => ({
    CompletedSessions: row.completed_sessions,
    Teacher: row.teacher_name,
    TotalMinutes: row.total_minutes,
    TotalCong: row.total_cong,
  }));
}

function writeXlsx(rows: object[], sheetName: string, filename: string) {
  XLSX.writeFile(rowsToWorkbook(rows, sheetName), filename);
}

function workbookBytes(written: ArrayBuffer | ArrayBufferView) {
  if (written instanceof ArrayBuffer) return new Uint8Array(written);
  return new Uint8Array(
    written.buffer,
    written.byteOffset,
    written.byteLength
  ).slice();
}

// SheetJS community cannot write font colors; load the styled writer on export.
export async function buildDetailedTutoringXlsx(
  rows: TutoringDetailedExportRow[],
  support: { rows: SupportRow[]; limited: boolean } | { unavailable: string }
) {
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Detailed');
  sheet.addRows(escapeSpreadsheetMatrix([DETAILED_HEADERS]));
  const studentColumn = DETAILED_HEADERS.indexOf('Student') + 1;

  for (const source of rows) {
    const display = detailedDisplayRow(source);
    const excelRow = sheet.addRow(
      DETAILED_HEADERS.map((header) =>
        escapeSpreadsheetFormula(display[header])
      )
    );
    if (detailedStudentNeedsAttention(source)) {
      excelRow.getCell(studentColumn).font = {
        color: { argb: STUDENT_ATTENTION_ARGB },
      };
    }
  }

  const roster = workbook.addWorksheet('Support');
  if ('unavailable' in support) {
    roster.getColumn(1).width = 90;
    roster.addRow([escapeSpreadsheetFormula(support.unavailable)]);
    return workbookBytes(await workbook.xlsx.writeBuffer());
  }
  roster.columns = [{ width: 32 }, { width: 32 }, { width: 28 }, { width: 28 }];
  roster.views = [{ state: 'frozen', ySplit: 1 }];
  const suffix = support.limited ? ' (my sessions only)' : '';
  roster.addRow(
    [
      'Student',
      'Class',
      'Last completed' + suffix,
      'Next session' + suffix,
    ].map((value) => escapeSpreadsheetFormula(value))
  ).font = { bold: true };
  const slot = (session: SupportRow['last']) =>
    session
      ? [session.session_date, session.start_time].filter(Boolean).join(' ')
      : '';
  // Sort the complete roster, not the individual request pages.
  const names = new Intl.Collator('vi', { numeric: true });
  const ordered = [...support.rows].sort(
    (a, b) =>
      names.compare(a.group.name, b.group.name) ||
      names.compare(a.learner.name, b.learner.name) ||
      a.learner.id.localeCompare(b.learner.id, 'en') ||
      a.group.id.localeCompare(b.group.id, 'en')
  );
  for (const { learner, group, last, next } of ordered) {
    roster.addRow(
      [learner.name, group.name, slot(last), slot(next)].map((value) =>
        escapeSpreadsheetFormula(value)
      )
    );
  }

  return workbookBytes(await workbook.xlsx.writeBuffer());
}

async function exportSupport(
  wsId: string,
  assertActive: () => void,
  unavailable: string
) {
  const controller = new AbortController();
  const options = { signal: controller.signal, maxRetries: 0 };
  const check = () => {
    assertActive();
    controller.signal.throwIfAborted();
  };
  const read = async () => {
    const today = toIsoDate(new Date());
    const roster = await loadSupportRoster(wsId, check, options);
    return loadSupportPage(
      wsId,
      roster,
      roster.learners,
      today,
      check,
      false,
      options
    );
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Support export timed out')),
        30_000
      );
    });
    return await Promise.race([read(), deadline]);
  } catch {
    // Never turn a workspace or actor change into a successful download.
    assertActive();
    return { unavailable };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function writeDetailedXlsx(
  rows: TutoringDetailedExportRow[],
  wsId: string,
  assertActive: () => void,
  unavailable: string
) {
  const support = await exportSupport(wsId, assertActive, unavailable);
  assertActive();
  const bytes = await buildDetailedTutoringXlsx(rows, support);
  assertActive();
  downloadBlob(
    new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'tutoring-detailed.xlsx'
  );
}

export async function runTutoringExport({
  format,
  assertActive,
  supportUnavailable,
  query,
  wsId,
}: {
  format: TutoringExportFormat;
  assertActive?: () => void;
  supportUnavailable?: string;
  query: InternalApiQuery;
  wsId: string;
}) {
  if (format === 'detailed-xlsx') {
    if (!assertActive) throw new Error('Missing workspace actor');
    assertActive();
  }
  const wantsPayroll = format.startsWith('payroll');
  const response = await exportTutoringSessions(wsId, {
    ...query,
    mode: wantsPayroll ? 'payroll' : 'detailed',
  });

  if (wantsPayroll) {
    if (response.mode !== 'payroll') {
      throw new Error('Unexpected export mode');
    }
    const rows = toPayrollExportRows(response.data);
    if (format === 'payroll-csv') {
      writeCsv(rows, 'tutoring-payroll.csv');
      return rows.length;
    }
    writeXlsx(rows, 'Payroll', 'tutoring-payroll.xlsx');
    return rows.length;
  }

  if (response.mode !== 'detailed') {
    throw new Error('Unexpected export mode');
  }

  const rows = toDetailedExportRows(response.data);
  if (format === 'detailed-csv') {
    writeCsv(rows, 'tutoring-detailed.csv');
    return rows.length;
  }

  if (!assertActive) throw new Error('Missing workspace actor');
  if (!supportUnavailable) throw new Error('Missing Support sheet message');
  await writeDetailedXlsx(
    response.data,
    wsId,
    assertActive,
    supportUnavailable
  );
  return rows.length;
}

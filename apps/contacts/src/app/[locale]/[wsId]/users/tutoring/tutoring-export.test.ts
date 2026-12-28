import type {
  TutoringDetailedExportRow,
  TutoringPayrollExportRow,
} from '@tuturuuu/internal-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const exportTutoringSessions = vi.fn();
const writeFile = vi.fn();
const support = vi.hoisted(() => ({
  groups: vi.fn(),
  members: vi.fn(),
  sessions: vi.fn(),
  permission: vi.fn(),
  policy: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/tutoring', () => ({
  getTutoringPolicy: support.policy,
  listTutoringTeachers: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaceUserGroups: support.groups,
  listWorkspaceUserGroupMembers: support.members,
  listTutoringSessions: support.sessions,
  checkWorkspacePermission: support.permission,
  exportTutoringSessions: (...args: unknown[]) =>
    exportTutoringSessions(...args) as unknown,
}));

vi.mock('@tuturuuu/ui/xlsx', () => ({
  XLSX: {
    utils: {
      book_append_sheet: vi.fn(),
      book_new: vi.fn(() => ({})),
      json_to_sheet: vi.fn(() => ({})),
    },
    writeFile: (...args: unknown[]) => writeFile(...args),
  },
}));

import type { Cell } from 'exceljs';
import en from '../../../../../../messages/en.json';
import viMessages from '../../../../../../messages/vi.json';
import {
  buildDetailedTutoringXlsx,
  detailedStudentNeedsAttention,
  runTutoringExport,
  toDetailedExportRows,
  toPayrollExportRows,
} from './tutoring-export';

const detailedRow = {
  attendance_status: 'DONE',
  content: '=cmd|/c calc',
  date: '2026-08-29',
  duration_minutes: 45,
  group_name: 'Class A',
  id: 'session-1',
  reason_type: 'CUSTOM',
  student_name: 'Mai',
  teacher_name: 'Binh',
  time: '18:00',
} as TutoringDetailedExportRow;

const payrollRow = {
  completed_sessions: 3,
  teacher_name: 'Binh',
  total_minutes: 135,
  total_cong: 3,
} as TutoringPayrollExportRow;

function session(
  id: string,
  studentName: string,
  teacherName: string,
  time: string,
  teacherId?: string | null
): TutoringDetailedExportRow {
  return {
    ...detailedRow,
    id,
    student_name: studentName,
    teacher_name: teacherName,
    teacher_user_id: teacherId,
    time,
  };
}

describe('tutoring export mappers', () => {
  it('renames detailed API fields to display headers', () => {
    expect(toDetailedExportRows([detailedRow])[0]).toEqual({
      AttendanceStatus: 'DONE',
      Campus: '',
      Content: '=cmd|/c calc',
      Date: '2026-08-29',
      DurationMinutes: 45,
      Group: 'Class A',
      ReasonType: 'CUSTOM',
      Student: 'Mai',
      Teacher: 'Binh',
      Time: '18:00',
    });
  });

  it('exports the resolved tutoring campus', () => {
    expect(
      toDetailedExportRows([{ ...detailedRow, campus: 'CS2' }])[0]?.Campus
    ).toBe('CS2');
  });

  it('gives payroll rows the same display-header treatment', () => {
    expect(toPayrollExportRows([payrollRow])[0]).toEqual({
      CompletedSessions: 3,
      Teacher: 'Binh',
      TotalMinutes: 135,
      TotalCong: 3,
    });
  });

  it('flags a missing teacher and a missing clock time separately', () => {
    expect(detailedStudentNeedsAttention(detailedRow)).toBe(false);
    expect(
      detailedStudentNeedsAttention(
        session('blank-teacher', 'Lan', '', '18:00', null)
      )
    ).toBe(true);
    expect(
      detailedStudentNeedsAttention(session('blank-time', 'Hoa', 'Binh', ''))
    ).toBe(true);
    expect(
      detailedStudentNeedsAttention(
        session('sentinel-teacher', 'An', 'N/A', '09:30', null)
      )
    ).toBe(true);
    expect(
      detailedStudentNeedsAttention(
        session('named-unassigned', 'Cuc', 'Unassigned', '07:15')
      )
    ).toBe(false);
    expect(
      detailedStudentNeedsAttention(
        session('placeholder-time', 'Dao', 'Binh', 'Chưa xác định')
      )
    ).toBe(true);
    expect(
      detailedStudentNeedsAttention(session('midnight', 'Gio', 'Binh', '00:00'))
    ).toBe(false);
    expect(
      detailedStudentNeedsAttention(
        session('unnamed-student', 'N/A', 'Binh', '18:00')
      )
    ).toBe(false);
  });
});

describe('runTutoringExport', () => {
  beforeEach(() => {
    exportTutoringSessions.mockReset();
    writeFile.mockClear();
    for (const mock of Object.values(support)) mock.mockReset();
    support.policy.mockResolvedValue({
      policy: { supportGroupIds: ['support'], tutorGroupIds: [] },
    });
    support.permission.mockResolvedValue({ hasPermission: true });
    const group = { id: 'support', name: 'Support' };
    support.groups.mockImplementation((_ws, query) =>
      query.userId
        ? { data: [group, { id: 'class', name: '+Class' }], count: 2 }
        : { data: [group], count: 1 }
    );
    support.members
      .mockResolvedValueOnce({
        data: [{ id: 'a', full_name: '=Ana' }],
        next: 1,
      })
      .mockResolvedValue({ data: [{ id: 'b', full_name: 'Bao' }] });
    const session = {
      student_user_id: 'a',
      group_id: 'class',
      start_time: '11:00',
    };
    support.sessions.mockImplementation((_ws, query) =>
      query.studentUserId === 'a'
        ? {
            data: [
              {
                ...session,
                id: 'done',
                attendance_status: 'DONE',
                session_date: '2020-01-01',
              },
              {
                ...session,
                id: 'next',
                attendance_status: 'PENDING',
                session_date: '2099-01-01',
              },
            ],
            count: 2,
          }
        : { data: [], count: 0 }
    );
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  async function exportedCsv(data: TutoringDetailedExportRow[]) {
    exportTutoringSessions.mockResolvedValue({ data, mode: 'detailed' });
    let captured: Blob | undefined;
    globalThis.URL.createObjectURL = vi.fn((blob: Blob) => {
      captured = blob;
      return 'blob:csv';
    });
    await runTutoringExport({
      format: 'detailed-csv',
      query: {},
      wsId: 'ws-1',
    });
    if (!(captured instanceof Blob)) throw new Error('No CSV downloaded');
    return (await captured.text()).split('\r\n');
  }

  it('escapes spreadsheet formulae so exported content cannot execute', async () => {
    const [header, row] = await exportedCsv([
      { ...detailedRow, student_name: '=HYPERLINK("https://x.test","y")' },
    ]);

    expect(header).toBe(
      'AttendanceStatus,Campus,Content,Date,DurationMinutes,Group,ReasonType,Student,Teacher,Time'
    );
    expect(row).toBe(
      `DONE,,"'=cmd|/c calc",2026-08-29,45,Class A,CUSTOM,"'=HYPERLINK(""https://x.test"",""y"")",Binh,18:00`
    );
  });

  it('escapes a formula that continues onto another line', async () => {
    const lines = await exportedCsv([
      { ...detailedRow, content: '=WEBSERVICE("https://x.test")\nnotes' },
    ]);

    expect(lines[1]).toContain(`"'=WEBSERVICE(""https://x.test"")\nnotes"`);
  });

  it('keeps negative numbers numeric and plain text unchanged', async () => {
    const [, row] = await exportedCsv([
      { ...detailedRow, content: 'Ôn tập - chương 2', duration_minutes: -15 },
    ]);

    expect(row).toBe(
      'DONE,,Ôn tập - chương 2,2026-08-29,-15,Class A,CUSTOM,Mai,Binh,18:00'
    );
  });

  it('requests the payroll mode for a payroll format', async () => {
    exportTutoringSessions.mockResolvedValue({
      data: [payrollRow],
      mode: 'payroll',
    });

    await expect(
      runTutoringExport({ format: 'payroll-xlsx', query: {}, wsId: 'ws-1' })
    ).resolves.toBe(1);
    expect(exportTutoringSessions).toHaveBeenCalledWith('ws-1', {
      mode: 'payroll',
    });
    expect(writeFile).toHaveBeenCalled();
  });

  it('refuses a response whose mode does not match the request', async () => {
    exportTutoringSessions.mockResolvedValue({
      data: [payrollRow],
      mode: 'payroll',
    });

    await expect(
      runTutoringExport({ format: 'detailed-csv', query: {}, wsId: 'ws-1' })
    ).rejects.toThrow('Unexpected export mode');
  });

  it.each([
    en['ws-tutoring'].export_support_unavailable,
    viMessages['ws-tutoring'].export_support_unavailable,
  ])(
    'keeps the Detailed data and only the translated notice on a roster failure: %s',
    async (message) => {
      exportTutoringSessions.mockResolvedValue({
        data: [detailedRow],
        mode: 'detailed',
      });
      support.members.mockRejectedValueOnce(new Error('page two'));
      const capture = vi.fn((_blob: Blob) => 'blob:detailed');
      globalThis.URL.createObjectURL = capture;
      await expect(
        runTutoringExport({
          format: 'detailed-xlsx',
          query: {},
          wsId: 'ws-1',
          assertActive: vi.fn(),
          supportUnavailable: message,
        })
      ).resolves.toBe(1);
      expect(support.members).toHaveBeenCalledTimes(2);
      expect(capture).toHaveBeenCalledOnce();
      const blob = capture.mock.calls[0]?.[0];
      if (!blob) throw new Error('No workbook');
      const { Workbook } = await import('exceljs');
      const workbook = new Workbook();
      await workbook.xlsx.load(
        (await blob.arrayBuffer()) as unknown as Parameters<
          typeof workbook.xlsx.load
        >[0]
      );
      expect(workbook.getWorksheet('Detailed')?.getCell('H2').value).toBe(
        'Mai'
      );
      const sheet = workbook.getWorksheet('Support');
      expect(sheet?.rowCount).toBe(1);
      expect(sheet?.getCell('A1').value).toBe(message);
    }
  );

  it('stops stalled reads and still downloads Detailed', async () => {
    exportTutoringSessions.mockResolvedValue({
      data: [detailedRow],
      mode: 'detailed',
    });
    support.policy.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const pending = runTutoringExport({
        format: 'detailed-xlsx',
        query: {},
        wsId: 'ws-1',
        assertActive: vi.fn(),
        supportUnavailable: 'Retry',
      });
      await vi.advanceTimersByTimeAsync(30_000);
      vi.useRealTimers();
      await expect(pending).resolves.toBe(1);
      expect(support.policy.mock.calls[0]?.[1].signal.aborted).toBe(true);
      expect(URL.createObjectURL).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops before download if the account changes during history reads', async () => {
    exportTutoringSessions.mockResolvedValue({ data: [], mode: 'detailed' });
    const assertActive = () => {
      if (support.sessions.mock.calls.length) throw new Error('inactive');
    };
    await expect(
      runTutoringExport({
        format: 'detailed-xlsx',
        query: {},
        wsId: 'ws-1',
        assertActive,
        supportUnavailable: 'Retry',
      })
    ).rejects.toThrow('inactive');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('writes a red Student font only for a missing teacher or clock time', async () => {
    const rows = [
      session('complete', 'Mai', 'Binh', '18:00'),
      session('blank-teacher', 'Lan', '', '18:00', null),
      session('blank-time', 'Hoa', 'Binh', ''),
      session('sentinel-teacher', 'An', 'N/A', '09:30', null),
      session('named-unassigned', 'Cuc', 'Unassigned', '07:15'),
      session('placeholder-time', 'Dao', 'Binh', 'Chưa xác định'),
      session('midnight', 'Gio', 'Binh', '00:00'),
      session('unnamed-student', 'N/A', 'Binh', '18:00'),
      session('unnamed-teacher', 'Kim', 'N/A', '18:00', 'teacher-1'),
      session('legacy-unnamed-teacher', 'Linh', 'N/A', '18:00'),
      session('detached-teacher', 'Lien', 'Binh', '18:00', null),
    ];
    exportTutoringSessions.mockResolvedValue({
      data: rows,
      mode: 'detailed',
    });
    let captured: Blob | undefined;
    globalThis.URL.createObjectURL = vi.fn((blob: Blob) => {
      captured = blob;
      return 'blob:detailed';
    });

    await expect(
      runTutoringExport({
        format: 'detailed-xlsx',
        query: { groupId: 'unrelated' },
        supportUnavailable: 'Retry',
        wsId: 'ws-1',
        assertActive: vi.fn(),
      })
    ).resolves.toBe(rows.length);
    expect(writeFile).not.toHaveBeenCalled();
    if (!(captured instanceof Blob)) {
      throw new Error('Detailed export did not download a workbook');
    }

    const { ValueType, Workbook } = await import('exceljs');
    const workbook = new Workbook();
    const bytes = await captured.arrayBuffer();
    await workbook.xlsx.load(
      bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]
    );
    expect(workbook.worksheets.map((w) => w.name)).toEqual([
      'Detailed',
      'Support',
    ]);
    const roster = workbook.getWorksheet('Support');
    expect(roster?.rowCount).toBe(3);
    expect(roster?.getRow(2).values).toEqual([
      undefined,
      "'=Ana",
      "'+Class",
      '2020-01-01 11:00',
      '2099-01-01 11:00',
    ]);
    expect(roster?.getRow(3).values).toEqual([
      undefined,
      'Bao',
      "'+Class",
      '',
      '',
    ]);
    const sheet = workbook.getWorksheet('Detailed');
    expect(sheet).toBeDefined();
    if (!sheet) return;

    const headerRow = sheet.getRow(1);
    expect((headerRow.values as unknown[]).slice(1)).toEqual([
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
    ]);
    const columnOf = (header: string) => {
      for (let column = 1; column <= headerRow.cellCount; column += 1) {
        if (headerRow.getCell(column).value === header) return column;
      }
      throw new Error(`Missing ${header} column`);
    };
    const studentColumn = columnOf('Student');
    const teacherColumn = columnOf('Teacher');
    const contentColumn = columnOf('Content');
    const durationColumn = columnOf('DurationMinutes');
    const fontArgb = (cell: Cell) => cell.font?.color?.argb;

    expect(fontArgb(headerRow.getCell(studentColumn))).toBeUndefined();

    const rowByStudent = (name: string) => {
      for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
        const row = sheet.getRow(rowNumber);
        if (row.getCell(studentColumn).value === name) return row;
      }
      throw new Error(`Missing student ${name}`);
    };

    for (const name of ['Mai', 'Cuc', 'Gio', 'N/A', 'Kim', 'Linh']) {
      const row = rowByStudent(name);
      expect(fontArgb(row.getCell(studentColumn))).toBeUndefined();
      expect(fontArgb(row.getCell(teacherColumn))).toBeUndefined();
    }

    for (const name of ['Lan', 'Hoa', 'An', 'Dao', 'Lien']) {
      const row = rowByStudent(name);
      expect(fontArgb(row.getCell(studentColumn))).toBe('FFFF0000');
      expect(fontArgb(row.getCell(teacherColumn))).toBeUndefined();
      expect(fontArgb(row.getCell(contentColumn))).toBeUndefined();
    }

    const complete = rowByStudent('Mai');
    const content = complete.getCell(contentColumn);
    expect(content.value).toBe("'=cmd|/c calc");
    expect(content.type).not.toBe(ValueType.Formula);
    expect(complete.getCell(durationColumn).value).toBe(45);
    expect(rowByStudent('Lan').getCell(teacherColumn).value).toBe('');
    expect(rowByStudent('An').getCell(teacherColumn).value).toBe('N/A');
  });
});

it('orders the whole Support sheet by Vietnamese class, student and stable IDs', async () => {
  const { Workbook } = await import('exceljs');
  const rows = [
    ['Lớp 10', 'An', '1', 'c'],
    ['Lớp 2', 'Đan', '3', 'b'],
    ['Lớp 2', 'Dung', '2', 'b'],
    ['Lớp 2', 'Dung', '1', 'b'],
    ['Lớp 2', 'Dung', '1', 'a'],
    ['Lớp 2', 'Em', '4', 'b'],
  ] as const;
  const roster = rows.map(([group, name, id, classId], index) => ({
    learner: { id, name },
    group: { id: classId, name: group },
    hasHistory: true,
    last: {
      session_date: '2026-12-20',
      start_time: '0' + index + ':00',
      reason_type: 'WEAK_SUPPORT' as const,
    },
  }));
  for (const data of [roster, [...roster].reverse()]) {
    const bytes = await buildDetailedTutoringXlsx([], {
      rows: data,
      limited: true,
    });
    const book = new Workbook();
    await book.xlsx.load(
      bytes as unknown as Parameters<typeof book.xlsx.load>[0]
    );
    const sheet = book.getWorksheet('Support');
    expect(sheet?.getCell('C1').value).toBe(
      'Last completed (my sessions only)'
    );
    expect(data.map((_, i) => sheet?.getCell('C' + (i + 2)).value)).toEqual(
      [4, 3, 2, 1, 5, 0].map((i) => '2026-12-20 0' + i + ':00')
    );
  }
});

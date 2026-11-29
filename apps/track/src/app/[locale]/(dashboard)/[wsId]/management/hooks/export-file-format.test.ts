import { XLSX } from '@tuturuuu/ui/xlsx';
import { describe, expect, it } from 'vitest';
import {
  type ExportDataRow,
  serializeTimeTrackingCsv,
  serializeTimeTrackingWorkbook,
} from './export-file-format';

const row: ExportDataRow = {
  user: '=HYPERLINK("https://attacker.example","Open")',
  period: '2026-04-10',
  periodType: 'Daily',
  sessionCount: 2,
  periodDuration: '01:00:00',
  periodDurationSeconds: -3600,
  totalDuration: '01:00:00',
  totalDurationSeconds: 3600,
  averageDuration: '00:30:00',
  status: 'completed',
  firstStartTime: '2026-04-10 08:00:00',
  lastEndTime: 'N/A',
  sessionTitles: '+1+cmd|calc\nDeep work; Review - PR',
};

describe('time tracking export files', () => {
  it('escapes formulas in CSV and keeps numbers numeric', () => {
    const [header, ...data] = serializeTimeTrackingCsv([row]).split('\n');

    expect(header).toBe(
      'User,Period,Period Type,Session Count,Period Duration,Period Duration (Seconds),Total Duration,Total Duration (Seconds),Average Duration,Status,First Start Time,Last End Time,Session Titles'
    );
    expect(data.join('\n')).toBe(
      `"'=HYPERLINK(""https://attacker.example"",""Open"")",2026-04-10,Daily,2,01:00:00,-3600,01:00:00,3600,00:30:00,completed,2026-04-10 08:00:00,N/A,"'+1+cmd|calc\nDeep work; Review - PR"`
    );
  });

  it('writes escaped text cells and numeric cells to XLSX', () => {
    const workbook = XLSX.read(serializeTimeTrackingWorkbook([row]), {
      type: 'array',
    });
    const sheet = workbook.Sheets['Time Tracking Sessions'];

    expect(sheet?.A2).toMatchObject({
      t: 's',
      v: `'=HYPERLINK("https://attacker.example","Open")`,
    });
    expect(sheet?.A2?.f).toBeUndefined();
    expect(sheet?.F2).toMatchObject({ t: 'n', v: -3600 });
    expect(sheet?.J2).toMatchObject({ t: 's', v: 'completed' });
    expect(sheet?.M2).toMatchObject({
      t: 's',
      v: "'+1+cmd|calc\nDeep work; Review - PR",
    });
  });
});

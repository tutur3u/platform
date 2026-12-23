import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { parseDocument, XLSX } from '../src/data/document-parse';
import { extractDocument } from '../src/data/text-extract';
import { memoryKeychain, temporaryHome } from './helpers';
import { datedWorkbook } from './office-files';

const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
/** A day as Excel stores it. */
const days = (text: string, start = Date.UTC(1899, 11, 30)) => (Date.parse(`${text}Z`) - start) / 86_400_000;
const lines = async (file: Uint8Array) => (await parseDocument(Buffer.from(file), XLSX)).text.split('\n').slice(1);

const cells: [value: string | number, format: string | number, shown: string, formula?: string][] = [
  [days('1952-10-11T14:35:27'), 'dd-mmm-yyyy hh:mm', '1952-10-11 14:35'], [days('2026-12-23T22:10'), 'dd/mm/yyyy hh:mm:ss', '2026-12-23 22:10:00'],
  [days('2022-01-01T00:00'), 'd-mmm', '2022-01-01'], [days('2022-01-01T23:59'), 'YYYY-MM-DD', '2022-01-01'], [days('2022-01-01T00:00'), 'yyyy-mm-dd h:mm AM/PM', '2022-01-01 00:00'],
  [0.607951388887, 'hh:mm', '14:35'], [0.607951388887, 'h:mm:ss AM/PM', '14:35:27'], [83.45 / 86_400, 'mm:ss.00', '00:01:23.45'], [days('2022-01-01T09:05'), 'h:mm', '09:05'],
  // The clocks in Los Angeles skip 02:30 on this day, and those in Auckland have it twice on the other one.
  [days('2026-03-08T02:30'), 'yyyy-mm-dd hh:mm', '2026-03-08 02:30'], [days('2026-04-05T02:30'), 'yyyy-mm-dd hh:mm', '2026-04-05 02:30'],
  [days('2026-12-24T18:00'), 'yyyy-mm-dd hh:mm', '2026-12-24 18:00', 'A2+1'], [days('2026-12-24T00:00'), 'dd/mm/yyyy', '2026-12-24', 'TODAY()+1'],
  [3.14159, '[h]:mm:ss', '75:23:53'], [40 / 24, '[h]:mm', '40:00'], [-1.5, '[hh]:mm', '-36:00'], [3.14159, '[h]', '75:23'], [1.25, '[h]:mm', '30:00', 'SUM(A1:A2)'],
  [1, 'yyyy-mm-dd', '1900-01-01'], [61, 'yyyy-mm-dd', '1900-03-01'], [0, 'yyyy-mm-dd', '0'], [-3, 'yyyy-mm-dd', '-3'], [1e12, 'yyyy-mm-dd', '1000000000000'],
  // Excel's own formats: a day, a time, both, and lengths of time.
  [days('2026-12-24T18:00'), 14, '2026-12-24'], [0.75, 20, '18:00'], [days('2026-12-24T18:00'), 22, '2026-12-24 18:00'], [83 / 86_400, 45, '00:01:23'], [40 / 24, 46, '40:00:00'], [83.4 / 86_400, 47, '00:01:23.4'], [7, 1, '7'], [0.5, 10, '0.5'],
  // Letters that stand for themselves make no date.
  [1200, '0\\ \\k\\m', '1200'], [35.5, '#,##0.0 "days"', '35.5'], [12.5, '[Red]0.0;[$€-407]0.0', '12.5'], [0.25, '0.00E+00', '0.25'],
  // A file can also hold the day itself.
  ['1952-10-11T14:35:00', 'yyyy-mm-dd hh:mm', '1952-10-11 14:35:00'],
];

test('dates, times and lengths of time in an Excel file are read as they stand there, in every time zone', async () => {
  for (const place of ['America/Los_Angeles', 'Asia/Ho_Chi_Minh', 'Pacific/Auckland']) {
    process.env.TZ = place;
    // The change has to reach the clock, or this checks one zone three times.
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe({ 'America/Los_Angeles': 480, 'Asia/Ho_Chi_Minh': -420, 'Pacific/Auckland': -780 }[place]!);
    expect(await lines(datedWorkbook(cells.map(([value, format, , formula]) => [value, format, formula])))).toEqual(cells.map(([, , shown]) => shown));
    for (const mark of ['1', 'true']) {
      const old = Date.UTC(1904, 0, 1);
      expect(await lines(datedWorkbook([[days('1952-10-11T14:35', old), 'yyyy-mm-dd hh:mm'], [0, 'yyyy-mm-dd'], [0.75, 'hh:mm'], [1.5, '[h]:mm']], mark))).toEqual(['1952-10-11 14:35', '1904-01-01', '18:00', '36:00']);
    }
  }
}, 30_000);

test('a connected folder keeps the dates of Excel and CSV files as they stand there', async () => {
  const { home, cleanup } = temporaryHome();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-dates-')));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const file = datedWorkbook([[days('2026-12-23T18:30'), 'dd/mm/yyyy hh:mm']]);
    expect((await extractDocument(Buffer.from(file), XLSX)).text).toBe('Costs\n2026-12-23 18:30');
    writeFileSync(join(folder, 'visits.xlsx'), file);
    writeFileSync(join(folder, 'visits.csv'), 'Visit,When\nDentist,23/12/2026 18:30\n');
    await app.mind.sources.connect([folder]);
    await app.mind.sources.scan(new AbortController().signal, () => {});
    const texts = app.db.query('SELECT data FROM records ORDER BY data').all().map((row) => JSON.parse((row as { data: string }).data).text).sort();
    expect(texts).toEqual(['Costs\n2026-12-23 18:30', 'Visit,When\nDentist,23/12/2026 18:30']);
  } finally {
    app.close();
    rmSync(folder, { recursive: true, force: true });
    cleanup();
  }
}, 30_000);

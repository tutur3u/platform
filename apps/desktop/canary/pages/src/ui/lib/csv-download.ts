import { csvCell } from '../../domain/export';
import { downloadText } from './download';

export function downloadRows(file: string, rows: readonly object[]) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]!);
  const cell = (value: unknown) => csvCell(value == null || typeof value === 'number' ? value : String(value));
  const values = rows.map((row) => columns.map((key) => cell((row as Record<string, unknown>)[key])).join(','));
  downloadText(file, '\uFEFF' + [columns.map(cell).join(','), ...values].join('\r\n') + '\r\n');
}

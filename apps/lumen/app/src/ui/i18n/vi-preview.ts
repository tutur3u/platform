import type { enPreview } from './en-preview';

export const viPreview: Record<keyof typeof enPreview, string> = {
  'preview.text': 'Phần chữ Lumen dùng',
  'preview.filter': 'Lọc dòng',
  'preview.row': '{n} dòng',
  'preview.rows': '{n} dòng',
  'preview.rowsOf': '{n} trên {all} dòng',
  'preview.rowsMost': 'Đang hiển thị {n} dòng đầu trong {all} dòng. Tệp vẫn nguyên vẹn.',
  'preview.rowsKept': 'Lumen giữ {n} dòng đầu. Phần còn lại chỉ có trong tệp gốc.',
  'preview.columnsMost': 'Số cột không hiển thị: {n}.',
  'preview.noRows': 'Không có dòng nào ở đây.',
  'preview.rowNumber': 'Dòng trong tệp',
  'preview.showRow': 'Dòng {n}',
  'preview.column': 'Cột {n}',
  'preview.sheets': 'Trang tính',
  'preview.moreSheets': 'Số trang tính không hiển thị: {n}',
};

export const en = {
  'sheets.title': 'Sheets',
  'sheets.hint':
    'Your sheets are kept on this Mac. You need no account and no internet.',
  'sheets.new': 'New sheet',
  'sheets.none': 'No sheets yet',
  'sheets.search': 'Search sheets',
  'sheets.sheet': 'Sheet {position}',
  'sheets.selectAll': 'Select all cells',
  'sheets.reference': 'Cell reference',
  'sheets.referenceHint': 'Go to a cell or range',
  'sheets.noReference': 'There is no such cell',
  'sheets.formula': 'Cell content',
  'sheets.formulaHint': 'Type a value or a formula',
  'sheets.tabs': 'Sheets',
  'sheets.addTab': 'Add a sheet',
  'sheets.cell': 'Edit the cell',
  'sheets.redo': 'Redo',
  'sheets.circular': 'This formula refers to itself',
  'sheets.notCounted':
    'Formulas don’t count this cell. Write numbers like 1500000 or 12.5.',
  'sheets.point':
    'Formulas read this as {value}. If you mean {whole}, write it without the point.',
  'sheets.result.notCounted':
    'Cells in here that don’t count as numbers: {count}.',
  'sheets.result.point':
    'Cells in here read as decimals, like 1.500 as 1.5: {count}.',
  'sheets.notCalculated':
    'The formulas here can’t be calculated. One of them uses something Tuturuuu doesn’t know, or there is too much to calculate.',
} as const;

export const vi: Record<keyof typeof en, string> = {
  'sheets.title': 'Bảng tính',
  'sheets.hint':
    'Bảng tính của bạn được lưu trên máy Mac này. Bạn không cần tài khoản hay internet.',
  'sheets.new': 'Bảng tính mới',
  'sheets.none': 'Chưa có bảng tính',
  'sheets.search': 'Tìm bảng tính',
  'sheets.sheet': 'Trang tính {position}',
  'sheets.selectAll': 'Chọn tất cả ô',
  'sheets.reference': 'Tham chiếu ô',
  'sheets.referenceHint': 'Nhập ô hoặc vùng ô',
  'sheets.noReference': 'Tham chiếu ô không hợp lệ',
  'sheets.formula': 'Nội dung ô',
  'sheets.formulaHint': 'Nhập giá trị hoặc công thức',
  'sheets.tabs': 'Trang tính',
  'sheets.addTab': 'Thêm trang tính',
  'sheets.cell': 'Chỉnh sửa ô',
  'sheets.redo': 'Làm lại',
  'sheets.circular': 'Công thức này tham chiếu đến chính nó',
  'sheets.notCounted':
    'Công thức không tính ô này. Hãy viết số như 1500000 hoặc 12.5.',
  'sheets.point':
    'Công thức hiểu ô này là {value}. Nếu bạn muốn nói {whole}, hãy viết không có dấu chấm.',
  'sheets.result.notCounted': 'Số ô ở đây không được tính là số: {count}.',
  'sheets.result.point':
    'Số ô ở đây được hiểu là số thập phân, như 1.500 là 1.5: {count}.',
  'sheets.notCalculated':
    'Không tính được các công thức ở đây. Có công thức dùng thứ Tuturuuu chưa biết, hoặc có quá nhiều thứ cần tính.',
};

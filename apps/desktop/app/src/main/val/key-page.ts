import { sheetWords } from '../key-window/key-page.ts';
import { type SheetPage, sheetPage } from '../key-window/sheet-page.ts';

/** The page of the window for the key of RMIT Val. */
export function valKeyPage(
  language: 'en' | 'vi',
  drawn: Pick<SheetPage, 'look' | 'isDark'>
): string {
  const vi = language === 'vi';
  return sheetPage({
    ...sheetWords(language),
    ...{ language, ...drawn },
    title: vi ? 'Thêm khóa RMIT Val' : 'Add your RMIT Val key',
    lines: [
      vi
        ? 'Khi bạn lưu, khóa được gửi tới val.rmit.edu.au để tải các mô hình của bạn.'
        : 'When you save, the key is sent to val.rmit.edu.au to load your models.',
    ],
    pattern: '(?=.{1,4096}$)[A-Za-z0-9._~+\\/\\-]+=*',
    problem: vi
      ? 'Nội dung này không giống một khóa Val. Hãy sao chép lại: không có dấu cách, tối đa 4096 ký tự.'
      : 'That doesn’t look like a Val key. Copy it again: no spaces, up to 4096 characters.',
  });
}

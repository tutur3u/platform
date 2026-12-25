import type { MenuItemConstructorOptions } from 'electron';
import { PRODUCT_NAME } from './config.ts';

/**
 * The items that Electron brings along, in the order of the menus. It names
 * them in English only. A line has the role, that name, and the Vietnamese one.
 */
export const MENU_TEXTS = [
  ['about', `About ${PRODUCT_NAME}`, `Giới thiệu về ${PRODUCT_NAME}`],
  ['services', 'Services', 'Dịch vụ'],
  ['hide', `Hide ${PRODUCT_NAME}`, `Ẩn ${PRODUCT_NAME}`],
  ['hideOthers', 'Hide Others', 'Ẩn các ứng dụng khác'],
  ['unhide', 'Show All', 'Hiển thị tất cả'],
  ['quit', `Quit ${PRODUCT_NAME}`, `Thoát ${PRODUCT_NAME}`],

  ['editMenu', 'Edit', 'Sửa'],
  ['undo', 'Undo', 'Hoàn tác'],
  ['redo', 'Redo', 'Làm lại'],
  ['cut', 'Cut', 'Cắt'],
  ['copy', 'Copy', 'Sao chép'],
  ['paste', 'Paste', 'Dán'],
  ['pasteAndMatchStyle', 'Paste and Match Style', 'Dán và khớp kiểu'],
  ['delete', 'Delete', 'Xóa'],
  ['selectAll', 'Select All', 'Chọn tất cả'],
  ['substitutions', 'Substitutions', 'Thay thế'],
  ['showSubstitutions', 'Show Substitutions', 'Hiển thị bảng thay thế'],
  ['toggleSmartQuotes', 'Smart Quotes', 'Dấu ngoặc kép thông minh'],
  ['toggleSmartDashes', 'Smart Dashes', 'Dấu gạch ngang thông minh'],
  ['toggleTextReplacement', 'Text Replacement', 'Thay thế văn bản'],
  ['speech', 'Speech', 'Giọng nói'],
  ['startSpeaking', 'Start Speaking', 'Bắt đầu đọc'],
  ['stopSpeaking', 'Stop Speaking', 'Dừng đọc'],

  ['resetZoom', 'Actual Size', 'Kích thước thực'],
  ['zoomIn', 'Zoom In', 'Phóng to'],
  ['zoomOut', 'Zoom Out', 'Thu nhỏ'],
  ['togglefullscreen', 'Toggle Full Screen', 'Bật/tắt toàn màn hình'],

  ['windowMenu', 'Window', 'Cửa sổ'],
  ['minimize', 'Minimize', 'Thu nhỏ'],
  ['zoom', 'Zoom', 'Thu phóng'],
  ['front', 'Bring All to Front', 'Đưa tất cả ra trước'],
] as const;

type Item = MenuItemConstructorOptions;
type Role = NonNullable<Item['role']>;
type Name = (typeof MENU_TEXTS)[number][0];

const vietnamese = (name: string) =>
  MENU_TEXTS.find(([role]) => role === name)?.[2];
const named = (name: Name, submenu: Item[]): Item => ({
  label: vietnamese(name) ?? '',
  submenu,
});
const line: Item = { type: 'separator' };
const roles = (...names: Role[]): Item[] => names.map((role) => ({ role }));

/** What Electron puts into these menus on a Mac. */
const INSIDE: Partial<Record<Role, () => Item[]>> = {
  appMenu: () => [
    ...roles('about'),
    line,
    ...roles('services'),
    line,
    ...roles('hide', 'hideOthers', 'unhide'),
    line,
    ...roles('quit'),
  ],
  editMenu: () => [
    ...roles('undo', 'redo'),
    line,
    ...roles('cut', 'copy', 'paste', 'pasteAndMatchStyle'),
    ...roles('delete', 'selectAll'),
    line,
    named('substitutions', [
      ...roles('showSubstitutions'),
      line,
      ...roles('toggleSmartQuotes', 'toggleSmartDashes'),
      ...roles('toggleTextReplacement'),
    ]),
    named('speech', roles('startSpeaking', 'stopSpeaking')),
  ],
  windowMenu: () => [...roles('minimize', 'zoom'), line, ...roles('front')],
};

/** The same menus with Vietnamese names for what Electron brings along. */
export function inVietnamese(items: Item[]): Item[] {
  return items.map((item) => {
    const { role } = item;
    const submenu = item.submenu ?? (role && INSIDE[role]?.());
    const label = item.label ?? (role && vietnamese(role));
    return {
      ...item,
      ...(label && { label }),
      ...(Array.isArray(submenu) && { submenu: inVietnamese(submenu) }),
    };
  });
}

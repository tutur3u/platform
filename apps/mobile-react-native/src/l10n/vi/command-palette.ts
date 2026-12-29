import type { enCommandPalette } from '../en/command-palette';

export const viCommandPalette = {
  commandPaletteActionUnavailable: 'Thao tác này không dùng được tại đây.',
  commandPaletteActions: 'Thao tác',
  commandPaletteCommands: 'Lệnh',
  commandPaletteControl: 'Ctrl',
  commandPaletteDestinations: 'Đi đến',
  commandPaletteEnterKey: 'Enter',
  commandPaletteEscapeKey: 'Esc',
  commandPaletteMoveSelection: 'Di chuyển vùng chọn',
  commandPaletteNewChat: 'Cuộc trò chuyện mới với Mira',
  commandPaletteNewItem: 'Tạo mục mới',
  commandPaletteNewItemDescription:
    'Tạo cuộc trò chuyện trong Mira, tạo công việc ở nơi khác',
  commandPaletteNoResults: 'Không tìm thấy công việc hoặc ghi chú phù hợp',
  commandPalettePlaceholder: 'Tìm lệnh, công việc và ghi chú',
  commandPaletteRecent: 'Gần đây',
  commandPaletteRunSelection: 'Chạy lệnh đã chọn',
  commandPaletteSearchResults: 'Công việc và ghi chú',
  commandPaletteSearchUnavailable: 'Không thể tải một số kết quả tìm kiếm.',
  commandPaletteShortcuts: 'Phím tắt',
  commandPaletteSwitchWorkspace: 'Chuyển không gian làm việc',
  commandPaletteTitle: 'Bảng lệnh',
  commandPaletteToggleTheme: 'Chuyển giao diện sáng hoặc tối',
  commandPaletteUntitledTask: 'Công việc chưa có tiêu đề',
} as const satisfies Record<keyof typeof enCommandPalette, string>;

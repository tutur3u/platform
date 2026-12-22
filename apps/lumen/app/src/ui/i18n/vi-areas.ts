import type { enAreas } from './en-areas';

export const viAreas: Record<keyof typeof enAreas, string> = {
  'graph.zoomIn': 'Phóng to',
  'graph.zoomOut': 'Thu nhỏ',
  'graph.zoomControls': 'Thu phóng đồ thị',
  'graph.area': 'Khám phá {name}, {n} bản ghi',
  'graph.areaFallback': 'Nhóm {n}',
  'graph.areaLink': '1 liên kết',
  'graph.areaMatch': '1 kết quả',
  'graph.areaRange': '{first} – {last}',
  'graph.areaLinks': '{n} liên kết',
  'graph.areaMatches': '{n} kết quả',
  'graph.areaChanges': 'Thêm {added}, xóa {removed}',
  'graph.areaHelp': 'Các nhóm dựa trên liên kết, từ trong tiêu đề và bộ sưu tập. Chọn một nhóm để khám phá. Dùng + và − để thu phóng, phím mũi tên để di chuyển và Home để xem toàn bộ.',
};

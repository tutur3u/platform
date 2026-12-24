import type { enWebSwitch } from './en-web-switch';

export const viWebSwitch: Record<keyof typeof enWebSwitch, string> = {
  'webSwitch.name': 'Web',
  'webSwitch.on': 'Tìm trên web đang bật. Nhấn để tắt.',
  'webSwitch.off': 'Tìm trên web đang tắt. Nhấn để bật.',
  'webSwitch.unknown': 'Lumen chưa biết tìm trên web đang bật hay tắt.',
  'webSwitch.limited': 'Chỉ cuộc trò chuyện về mọi bản ghi mới tìm được trên web.',
  'webSwitch.kept': 'Dự án này đã dùng web, nên không bao giờ dùng lại Tuturuuu AI Studio được nữa: nội dung web không bao giờ đi qua máy chủ của Tuturuuu. Hãy chọn mô hình khác.',
  'webSwitch.model': 'Mô hình này không tìm được trên web. Hãy chọn mô hình khác.',
  'webSwitch.ask': 'Bật tìm trên web?',
  'webSwitch.words': 'Từ tìm kiếm lấy từ câu hỏi của bạn được gửi đến Firecrawl, một dịch vụ ở Mỹ. Firecrawl chuyển chúng cho một dịch vụ tìm kiếm, đồng thời thấy địa chỉ internet của bạn và những trang được mở. Lumen không biết Firecrawl giữ dữ liệu này bao lâu.',
  'webSwitch.found': 'Nhà cung cấp mô hình của bạn nhận được những gì tìm thấy, kể cả nội dung các trang.',
  'webSwitch.free': 'Không mất phí khi bạn không dùng khóa riêng. Khi đó Firecrawl cho phép một số ít lần tìm mỗi ngày.',
  'webSwitch.paid': 'Lumen dùng tài khoản Firecrawl của bạn: {search} tín dụng cho một lần tìm, từ {page} tín dụng cho một trang. Sau {daily} tín dụng trong một ngày, Lumen không bắt đầu lần tìm nào nữa.',
  'webSwitch.stays': 'Tính năng này bật trong dự án này cho đến khi bạn tắt.',
  'webSwitch.exactly': 'Chính xác những gì rời khỏi máy này',
  'webSwitch.turnOn': 'Bật',
  'webSwitch.turnOnAsk': 'Bật và tìm',
  'webSwitch.isOn': 'Tìm trên web đã bật.',
  'webSwitch.again': 'Trả lời lại',
  'webSwitch.settings': 'Cài đặt',
};

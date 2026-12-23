import type { enDictation } from './en-dictation';

export const viDictation: Record<keyof typeof enDictation, string> = {
  'dictation.settings': 'Đọc để nhập',
  'dictation.settingsHelp': 'Chuyển lời bạn nói thành văn bản trong Chat. Việc này chạy trên máy Mac này, trừ khi bạn chọn Google. Lumen không bao giờ tự chuyển sang Google.',
  'dictation.settingsHelpCloud': 'Chuyển lời bạn nói thành văn bản trong Chat.',
  'dictation.staysHere': 'Âm thanh ở lại trên máy Mac này.',
  'dictation.goesToGoogle': 'Âm thanh được gửi cho Google, mỗi lần chỉ sau khi bạn chọn Gửi cho Google.',
  'dictation.cloudHint': 'Cần có mạng và khóa Google của riêng bạn.',
  'dictation.pace': 'Khoảng {n} giây cho một phút lời nói trên máy Mac này',
  'dictation.paceFast': 'Chưa đến một giây cho một phút lời nói trên máy Mac này',
  'dictation.paceUnknown': 'Tốc độ trên máy Mac này: hãy thử để biết',
  'dictation.testHelp': 'Hãy nói một câu, tối đa 15 giây, hoặc để một giọng của máy Mac này đọc câu ví dụ cho mô hình mà không phát ra tiếng. Âm thanh ở lại trên máy Mac này và không được lưu.',
  'dictation.testSpeak': 'Nói',
  'dictation.testSample': 'Dùng câu ví dụ',
  'dictation.testRead': 'Đã đọc cho mô hình: “{text}”',
  'dictation.testHeard': 'Mô hình viết: “{text}”',
  'dictation.testClose': 'Đóng',
  'dictation.microphone': 'Micrô',
  'dictation.microphoneSystem': 'Micrô macOS đang dùng',
  'dictation.microphoneHint': 'Dành cho Đọc để nhập và Trò chuyện.',
  'dictation.microphoneNames': 'Dành cho Đọc để nhập và Trò chuyện. Các micrô khác của bạn có thể hiện ở đây sau khi bạn nhấn Kiểm tra bên dưới một lần.',
  'dictation.microphoneGone': '{name} chưa được kết nối. Cho đến khi kết nối lại, Lumen dùng micrô macOS đang dùng.',
};

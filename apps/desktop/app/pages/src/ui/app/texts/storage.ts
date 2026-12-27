/** Settings, Sync and storage: where each app saves, and what opens without the internet. */
export const en = {
  'place.storage': 'Sync and storage',
  'place.words.storage':
    'Lumen chat sync synced storage saved save account offline internet data this mac',
  'storage.both':
    'An app with both places opens in the one chosen at the top of the sidebar.',
  'storage.privacy':
    'Anyone who uses your macOS account can see what you save on this Mac.',
  'storage.apps': 'Apps',
  'storage.says.account': 'In your account: needs internet.',
  'storage.says.needsAccount': 'Needs an account and internet.',
  'storage.says.web': 'On the website, no account needed. Needs internet.',
  'storage.says.here': 'Saved only on this Mac.',
  'storage.says.inLumen': 'Chats are saved on this Mac.',
  'storage.says.nothing': 'Saves nothing.',
  'storage.says.shows': 'On this Mac: needs internet and saves nothing.',
  'storage.says.offline': 'Opens offline.',
  'storage.says.questions':
    'Questions and records can go to the AI service you chose, unless it runs on this Mac.',
} as const;

export const vi: Record<keyof typeof en, string> = {
  'place.storage': 'Đồng bộ và lưu trữ',
  'place.words.storage':
    'Lumen trò chuyện đồng bộ lưu trữ lưu tài khoản ngoại tuyến mạng internet dữ liệu máy này',
  'storage.both':
    'Ứng dụng có ở cả hai nơi sẽ mở ở nơi bạn chọn ở đầu thanh bên.',
  'storage.privacy':
    'Bất cứ ai dùng tài khoản macOS của bạn đều có thể xem dữ liệu bạn lưu trên máy này.',
  'storage.apps': 'Ứng dụng',
  'storage.says.account': 'Trong tài khoản: mở khi có mạng.',
  'storage.says.needsAccount': 'Cần tài khoản. Mở khi có mạng.',
  'storage.says.web': 'Trên trang web, không cần tài khoản. Mở khi có mạng.',
  'storage.says.here': 'Chỉ lưu trên máy này.',
  'storage.says.inLumen': 'Cuộc trò chuyện được lưu trên máy này.',
  'storage.says.nothing': 'Không lưu gì.',
  'storage.says.shows': 'Trên máy này: mở khi có mạng và không lưu gì.',
  'storage.says.offline': 'Mở được khi ngoại tuyến.',
  'storage.says.questions':
    'Câu hỏi và bản ghi có thể được gửi tới dịch vụ AI bạn đã chọn, trừ khi AI chạy trên máy này.',
};

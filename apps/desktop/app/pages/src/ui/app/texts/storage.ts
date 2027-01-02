/** Settings, Sync and Storage: Offline mode, where each app saves, and what opens without the internet. */
export const en = {
  'place.sync': 'Sync',
  'place.words.sync':
    'sync and storage, synced synchronise offline mode internet network account',
  'place.storage': 'Storage',
  'place.words.storage':
    'sync and storage, Mira Lumen chat saved save account internet data this mac',
  'sync.hint':
    'What you save only on this Mac isn’t synced to your account.',
  'storage.both':
    'An app with both places opens in the one chosen at the top of the sidebar.',
  'storage.privacy':
    'Anyone who uses your macOS account can see what you save on this Mac.',
  'storage.offlineMode': 'Offline mode',
  'storage.offlineHint':
    'Tuturuuu connects to nothing on the internet and shows what’s saved on this Mac.',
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
  'place.sync': 'Đồng bộ',
  'place.words.sync':
    'đồng bộ và lưu trữ, chế độ ngoại tuyến mạng internet tài khoản',
  'place.storage': 'Lưu trữ',
  'place.words.storage':
    'đồng bộ và lưu trữ, Mira Lumen trò chuyện lưu tài khoản internet dữ liệu máy này',
  'sync.hint':
    'Những gì bạn chỉ lưu trên máy Mac này không được đồng bộ lên tài khoản.',
  'storage.both':
    'Ứng dụng có ở cả hai nơi sẽ mở ở nơi bạn chọn ở đầu thanh bên.',
  'storage.privacy':
    'Bất cứ ai dùng tài khoản macOS của bạn đều có thể xem dữ liệu bạn lưu trên máy này.',
  'storage.offlineMode': 'Chế độ ngoại tuyến',
  'storage.offlineHint':
    'Tuturuuu không kết nối với internet và chỉ hiện những gì đã lưu trên máy này.',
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

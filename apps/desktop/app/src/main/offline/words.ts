import type { AppLanguage } from '../../shared/apps/words.ts';

const en = {
  mode: 'Offline mode',
  title: 'You’re in Offline mode',
  app: '{app} isn’t available in Offline mode',
  body: 'It needs a connection, and Tuturuuu makes none until you go online. You stay signed in.',
  stay: 'Stay offline',
  goOnline: 'Go online',
  lumenBody:
    'Mira can’t run in Offline mode yet. Go online to use it. You stay signed in.',
  waiting: 'Offline mode (waiting for an update)',
  waitTitle: 'Offline mode is waiting for an update',
  waitBody:
    'Tuturuuu is looking for an update or downloading one, which can’t be stopped halfway. Until that ends, you’re still online. Choose Offline mode again to call it off.',
  nowTitle: 'Go offline now?',
  nowBody:
    'The update no longer needs the connection. Open pages of the website close, and a call in one of them ends.',
  stayOnline: 'Stay online',
  goOffline: 'Go offline',
  downloadTitle: 'Stop the download and go offline?',
  downloadBody:
    'A file is still being downloaded. Offline mode stops it, and the file isn’t saved.',
  busyTitle: 'Offline mode couldn’t start yet',
  busyBody:
    'Something else is still open or isn’t finished. Close or finish it, then choose Offline mode again.',
  homeBody:
    'Your last change on Home couldn’t be saved. Check the free space on the disk, then choose Offline mode again.',
  hereTitle: 'You now see what’s saved on this Mac',
  hereBody:
    'What you add now stays on this Mac and isn’t in your account. When you’re online again, choose “{mac}” at the top of the sidebar to find it.',
  notSavedTitle: 'This choice wasn’t saved',
  notSavedBody:
    'It holds until you quit Tuturuuu. Check the free space on the disk, then choose again.',
  ok: 'OK',
};
const vi: typeof en = {
  mode: 'Chế độ ngoại tuyến',
  title: 'Bạn đang ở chế độ ngoại tuyến',
  app: '{app} không dùng được ở chế độ ngoại tuyến',
  body: 'Việc này cần có mạng, và Tuturuuu không kết nối cho đến khi bạn chuyển sang trực tuyến. Bạn vẫn đăng nhập.',
  stay: 'Ở lại ngoại tuyến',
  goOnline: 'Chuyển sang trực tuyến',
  lumenBody:
    'Mira chưa chạy được ở chế độ ngoại tuyến. Hãy chuyển sang trực tuyến để dùng. Bạn vẫn đăng nhập.',
  waiting: 'Chế độ ngoại tuyến (đang chờ cập nhật)',
  waitTitle: 'Chế độ ngoại tuyến đang chờ bản cập nhật',
  waitBody:
    'Tuturuuu đang tìm hoặc tải một bản cập nhật và không thể dừng giữa chừng. Cho đến khi xong, bạn vẫn trực tuyến. Chọn lại Chế độ ngoại tuyến để hủy.',
  nowTitle: 'Chuyển sang ngoại tuyến ngay?',
  nowBody:
    'Bản cập nhật không cần mạng nữa. Các trang web đang mở sẽ đóng, và cuộc gọi trong đó sẽ kết thúc.',
  stayOnline: 'Ở lại trực tuyến',
  goOffline: 'Chuyển sang ngoại tuyến',
  downloadTitle: 'Dừng tải xuống và chuyển sang ngoại tuyến?',
  downloadBody:
    'Một tệp vẫn đang được tải xuống. Chế độ ngoại tuyến sẽ dừng việc này và tệp không được lưu.',
  busyTitle: 'Chưa bật được chế độ ngoại tuyến',
  busyBody:
    'Vẫn còn một việc đang mở hoặc chưa xong. Hãy đóng hoặc hoàn tất việc đó, rồi chọn lại Chế độ ngoại tuyến.',
  homeBody:
    'Thay đổi gần nhất trên Trang chủ chưa lưu được. Hãy kiểm tra dung lượng trống rồi chọn lại Chế độ ngoại tuyến.',
  hereTitle: 'Bây giờ bạn đang xem dữ liệu đã lưu trên máy này',
  hereBody:
    'Những gì bạn thêm lúc này nằm trên máy này, không có trong tài khoản. Khi trực tuyến lại, hãy chọn “{mac}” ở đầu thanh bên để xem.',
  notSavedTitle: 'Lựa chọn này chưa được lưu',
  notSavedBody:
    'Lựa chọn có hiệu lực đến khi bạn thoát Tuturuuu. Hãy kiểm tra dung lượng trống rồi chọn lại.',
  ok: 'Đóng',
};
export const offlineWords = (language: AppLanguage) =>
  language === 'vi' ? vi : en;

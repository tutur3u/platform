const en = {
  go: 'Go',
  home: 'Home',
  finance: 'Finance',
  forms: 'Forms',
  meet: 'Meet',
  tasks: 'Tasks',
  back: 'Back',
  forward: 'Forward',
  view: 'View',
  reload: 'Reload',
  offlineTitle: 'Tuturuuu can’t be reached',
  offlineBody: 'Check your internet connection, then try again.',
  retry: 'Try again',
  entireScreen: 'Screen',
};

export type Strings = typeof en;

const vi: Strings = {
  go: 'Đi tới',
  home: 'Trang chủ',
  finance: 'Tài chính',
  forms: 'Biểu mẫu',
  meet: 'Cuộc họp',
  tasks: 'Công việc',
  back: 'Quay lại',
  forward: 'Tiến tới',
  view: 'Xem',
  reload: 'Tải lại',
  offlineTitle: 'Không thể kết nối tới Tuturuuu',
  offlineBody: 'Hãy kiểm tra kết nối mạng rồi thử lại.',
  retry: 'Thử lại',
  entireScreen: 'Màn hình',
};

export function languageOf(locale: string): 'en' | 'vi' {
  return /^vi(?:-|_|$)/i.test(locale) ? 'vi' : 'en';
}

export function stringsFor(locale: string): Strings {
  return languageOf(locale) === 'vi' ? vi : en;
}

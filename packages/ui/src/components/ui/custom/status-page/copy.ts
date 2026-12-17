export type StatusPageLocale = 'en' | 'vi';
export type StatusPageVariant = 'not-found' | 'error' | 'session-expired';

interface VariantCopy {
  code: string;
  title: string;
  description: string;
  documentTitle: string;
}

export interface StatusPageCopy {
  'not-found': VariantCopy;
  error: VariantCopy;
  /** The sign-in session ended; the page reloads through sign-in. */
  'session-expired': VariantCopy;
  retry: string;
  signInAgain: string;
  /** Closes a notice. */
  dismiss: string;
  back: string;
  openApp: string;
  appHome: string;
  home: string;
  signIn: string;
  search: string;
  help: string;
  nav: string;
  reference: string;
  details: string;
  privacy: string;
  terms: string;
}

export const STATUS_PAGE_COPY: Record<StatusPageLocale, StatusPageCopy> = {
  en: {
    'not-found': {
      code: '404',
      title: 'We couldn’t find that page',
      description:
        'The link may be broken or the page may have moved. Check the address, or pick a place to go next.',
      documentTitle: 'Page not found · Tuturuuu',
    },
    error: {
      code: '500',
      title: 'Something went wrong',
      description:
        'Your work is safe. Try again, or head back to a page that works.',
      documentTitle: 'Something went wrong · Tuturuuu',
    },
    'session-expired': {
      code: '',
      title: 'Your sign-in session has ended',
      description:
        'Anything you already saved is kept. Sign in again to continue where you left off.',
      documentTitle: 'Session ended · Tuturuuu',
    },
    retry: 'Try again',
    signInAgain: 'Sign in again',
    dismiss: 'Dismiss',
    back: 'Go back',
    openApp: 'Open {app}',
    appHome: 'App home',
    home: 'Home',
    signIn: 'Sign in',
    search: 'Search',
    help: 'Help',
    nav: 'Helpful links',
    reference: 'Error reference',
    details: 'Developer details',
    privacy: 'Privacy',
    terms: 'Terms',
  },
  vi: {
    'not-found': {
      code: '404',
      title: 'Không tìm thấy trang này',
      description:
        'Liên kết có thể đã hỏng hoặc trang đã được chuyển đi. Hãy kiểm tra lại địa chỉ hoặc chọn nơi bạn muốn đến tiếp.',
      documentTitle: 'Không tìm thấy trang · Tuturuuu',
    },
    error: {
      code: '500',
      title: 'Đã có lỗi xảy ra',
      description:
        'Dữ liệu của bạn vẫn an toàn. Hãy thử lại hoặc quay về một trang đang hoạt động.',
      documentTitle: 'Đã có lỗi xảy ra · Tuturuuu',
    },
    'session-expired': {
      code: '',
      title: 'Phiên đăng nhập đã kết thúc',
      description:
        'Những gì bạn đã lưu vẫn được giữ nguyên. Hãy đăng nhập lại để tiếp tục.',
      documentTitle: 'Phiên đăng nhập đã kết thúc · Tuturuuu',
    },
    retry: 'Thử lại',
    signInAgain: 'Đăng nhập lại',
    dismiss: 'Đóng',
    back: 'Quay lại',
    openApp: 'Mở {app}',
    appHome: 'Trang ứng dụng',
    home: 'Trang chủ',
    signIn: 'Đăng nhập',
    search: 'Tìm kiếm',
    help: 'Trợ giúp',
    nav: 'Liên kết hữu ích',
    reference: 'Mã tham chiếu lỗi',
    details: 'Chi tiết cho nhà phát triển',
    privacy: 'Quyền riêng tư',
    terms: 'Điều khoản',
  },
};

/**
 * Resolves the page language from a locale tag (`vi`, `vi-VN`), a document
 * `lang`, or a URL path whose first segment is the locale (`/vi/...`, and the
 * roadmap's `/roadmap/vi/...`). Anything else is English.
 */
export function resolveStatusPageLocale(
  ...inputs: readonly (string | null | undefined)[]
): StatusPageLocale {
  for (const input of inputs) {
    if (!input) continue;
    const value = input.trim().toLowerCase();
    if (value.startsWith('/')) {
      const segments = value.split(/[?#]/u)[0]?.split('/').filter(Boolean);
      const first = segments?.[0] === 'roadmap' ? segments[1] : segments?.[0];
      if (first === 'vi') return 'vi';
      if (first === 'en') return 'en';
      continue;
    }
    if (value === 'vi' || value.startsWith('vi-')) return 'vi';
    if (value === 'en' || value.startsWith('en-')) return 'en';
  }
  return 'en';
}

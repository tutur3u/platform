import type { Language } from '../i18n';

const en = {
  title: 'Sign in to Tuturuuu',
  email: 'Email or username',
  emailHint: 'you@example.com',
  password: 'Password',
  passwordHint: 'Your password',
  forgot: 'Forgot password?',
  submit: 'Sign in',
  website: 'Other ways to sign in',
  inBrowser: 'Or in your browser',
  passkey: 'Passkey',
  waitTitle: 'Continue in your browser',
  waitText: 'Your browser should show the same number. Then press Continue there.',
  openAgain: 'Open the browser again',
  accountTitle: 'Is this your account?',
  keep: 'Continue',
  stranger: 'Not you? Sign out',
  codeTitle: 'Enter your code',
  codeText: 'Open your authenticator app to see your 6-digit code.',
  code: '6-digit code',
  verify: 'Verify',
  change: 'Use another account',
  stays: 'What is on this Mac stays on this Mac.',
  unsaved:
    'This computer has no safe place for your sign-in. You’ll sign in again each time you open the app.',
  cancel: 'Cancel',
  busy: 'Checking…',
  refused: 'Couldn’t sign in. Check your details, then try again.',
  badCode: 'That code didn’t work. Wait for a new one, then try again.',
  wait: 'Too many tries. Try again in {n} min.',
  offline:
    'The check couldn’t load. Check your internet connection, then try again.',
  unavailable:
    'Sign-in isn’t working here right now. Choose “Other ways to sign in”.',
  again: 'This sign-in has ended. Enter your password again.',
  ended: 'Your browser didn’t finish. Try again.',
};

export type SignInWords = typeof en;

const vi: SignInWords = {
  title: 'Đăng nhập Tuturuuu',
  email: 'Email hoặc tên người dùng',
  emailHint: 'ban@example.com',
  password: 'Mật khẩu',
  passwordHint: 'Mật khẩu của bạn',
  forgot: 'Quên mật khẩu?',
  submit: 'Đăng nhập',
  website: 'Cách đăng nhập khác',
  inBrowser: 'Hoặc trong trình duyệt',
  passkey: 'Khóa truy cập',
  waitTitle: 'Tiếp tục trong trình duyệt',
  waitText: 'Trình duyệt sẽ hiện cùng số này. Sau đó hãy nhấn Tiếp tục ở đó.',
  openAgain: 'Mở lại trình duyệt',
  accountTitle: 'Đây có phải tài khoản của bạn?',
  keep: 'Tiếp tục',
  stranger: 'Không phải bạn? Đăng xuất',
  codeTitle: 'Nhập mã xác thực',
  codeText: 'Mở ứng dụng xác thực để xem mã gồm 6 chữ số.',
  code: 'Mã 6 chữ số',
  verify: 'Xác minh',
  change: 'Dùng tài khoản khác',
  stays: 'Dữ liệu trên máy Mac này vẫn ở lại trên máy.',
  unsaved:
    'Máy tính này không có nơi lưu đăng nhập an toàn. Bạn sẽ cần đăng nhập lại mỗi khi mở ứng dụng.',
  cancel: 'Hủy',
  busy: 'Đang kiểm tra…',
  refused: 'Không đăng nhập được. Hãy kiểm tra thông tin rồi thử lại.',
  badCode: 'Mã không đúng. Hãy đợi mã mới rồi thử lại.',
  wait: 'Bạn đã thử quá nhiều lần. Hãy thử lại sau {n} phút.',
  offline:
    'Không tải được bước kiểm tra. Hãy kiểm tra kết nối Internet rồi thử lại.',
  unavailable: 'Hiện chưa thể đăng nhập ở đây. Hãy chọn “Cách đăng nhập khác”.',
  again: 'Lần đăng nhập này đã kết thúc. Hãy nhập lại mật khẩu.',
  ended: 'Trình duyệt chưa hoàn tất. Hãy thử lại.',
};

export const SIGN_IN_WORDS: Record<Language, SignInWords> = { en, vi };

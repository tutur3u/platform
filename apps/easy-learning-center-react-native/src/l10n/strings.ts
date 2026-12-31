/**
 * English and Vietnamese UI strings. `vi` is typed from `en`, so a missing or
 * extra key fails type-check instead of rendering an empty label.
 */
const en = {
  appName: 'EASY Learning Center',
  poweredBy: 'Powered by Tuturuuu',
  signInTitle: 'Parent sign in',
  signInSubtitle:
    'Use the Tuturuuu account linked to your child at EASY Learning Center.',
  email: 'Email',
  password: 'Password',
  emailInvalid: 'Enter a valid email address.',
  passwordRequired: 'Enter your password.',
  signIn: 'Sign in',
  useCodeInstead: 'Email me a sign-in code instead',
  usePasswordInstead: 'Sign in with a password instead',
  sendCode: 'Send code',
  codeSent: 'If {email} is registered, a 6-digit code is on its way.',
  code: 'Sign-in code',
  codeInvalid: 'Enter the 6-digit code.',
  verifyCode: 'Verify and sign in',
  changeEmail: 'Use a different email',
  retryAfter: 'Too many attempts. Try again in {seconds} seconds.',
  retryAfterMinutes: 'Too many attempts. Try again in {minutes} minutes.',
  retryAfterHours: 'Too many attempts. Try again in {hours} hours.',
  securityChecking: 'Running a quick security check…',
  securityCheckTitle: 'Security check',
  securityCheckBody:
    'Complete this check to continue signing in. It keeps your account safe from automated sign-in attempts.',
  securityCheckFailed:
    'The security check could not finish. Try again for a new check.',
  securityCheckCancelled:
    'Security check cancelled. Nothing was sent. Tap the button to try again.',
  securityCheckRejected:
    'The security check expired or was not accepted. Try again for a new check.',
  signInFailed: 'Sign-in failed. Check your details and try again.',
  codeMissing:
    'No code? You can request a new one after 15 minutes at the earliest, or contact EASY Learning Center for help.',
  contactHelp:
    'Email not registered with EASY Learning Center? Contact the center for help.',
  mfaTitle: 'Two-step verification',
  mfaBody: 'Enter the 6-digit code from the authenticator app for {email}.',
  mfaCode: 'Authenticator code',
  mfaVerify: 'Verify and continue',
  mfaCancel: 'Cancel and sign out',
  mfaInvalid:
    'That code did not work. Enter the current code from your authenticator app.',
  mfaRequired:
    'This account needs a verification step this app cannot complete, such as setting up an authenticator. Finish it in the Tuturuuu app, then sign in here.',
  configMissing: 'This build is not configured. Missing: {names}.',
  grades: 'Grades',
  invoices: 'Invoices',
  child: 'Child',
  switchChild: 'Switch child',
  noChildren: 'No linked children yet',
  noChildrenBody:
    'Ask EASY Learning Center to link your account to your child, then pull to refresh.',
  noGrades: 'No grades yet',
  noInvoices: 'No invoices',
  invoicesIncomplete: 'Some invoices couldn’t be shown.',
  checkInvoices: 'Contact EASY Learning Center to confirm the amounts.',
  retryAccess:
    'Try again. If this keeps happening, sign out and sign back in or contact EASY Learning Center.',
  loadFailed: 'Could not load this page.',
  notAuthorized:
    'You are not authorized to view this child. Contact EASY Learning Center.',
  sessionExpired: 'Your session ended. Please sign in again.',
  retry: 'Try again',
  offline: 'You are offline. Check your connection and try again.',
  signOut: 'Sign out',
  signOutConfirm:
    'Sign out of EASY Learning Center? Your session on this device ends.',
  signOutUnconfirmed:
    'You are signed out on this device, but we could not reach the server to confirm it.',
  signOutIncomplete:
    'This device could not delete the saved sign-in, so the app may open signed in again. Sign in and out again when you are online. If this message returns, uninstall the app.',
  cancel: 'Cancel',
  settings: 'Settings',
  account: 'Account',
  theme: 'Theme',
  system: 'System',
  light: 'Light',
  dark: 'Dark',
  demoNotice: 'Offline demo • Fictional family',
  openDemo: 'Explore sample family',
  sampleNotice: 'Everything here is an example. No real family is shown.',
  leaveSample: 'Leave sample',
  versionBuild: 'Version {version} (build {build})',
  preferenceFailed: 'This preference could not be saved on this phone.',
  close: 'Close',
  loading: 'Loading',
  language: 'Language',
  paid: 'Paid',
  unpaid: 'Unpaid',
  signedInAs: 'Signed in as {email}',
  privacyPolicy: 'Privacy policy',
  termsOfUse: 'Terms of use',
  forbidden: 'Access was refused.',
  notFound:
    'This child is no longer linked to your account. Contact EASY Learning Center.',
  rateLimited: 'Too many requests. Please wait a moment and try again.',
  invalidRequest: 'Something went wrong with this request.',
  unavailable: 'EASY Learning Center is unavailable right now. Try again soon.',
  partial: 'Partly paid',
  paidOf: 'Paid {paid} of {amount}',
  published: 'Published {date}',
  reports: 'Report',
  noReports: 'No reports yet',
  monthlyReports: 'Monthly',
  dailyReports: 'Daily',
  noDailyReports: 'No daily reports yet',
  homeworkIsDone: 'Homework done',
  homeworkIsNotDone: 'Homework not done',
  overallScore: 'Overall score',
  scoreTrend: 'Overall score by month',
  scoreUp: 'Up {by} from {month}',
  scoreDown: 'Down {by} from {month}',
  scoreSame: 'Same as {month}',
  attendedOf: '{attended} of {total} classes',
  overview: 'Overview',
  teacherComment: 'Teacher’s comment',
  attendance: 'Attendance',
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  marks: 'Tests and marks',
  test: 'Test',
  lessons: 'Lessons',
  lesson: 'Lesson',
  homework: 'Homework',
  lessonSummary: 'Lesson summary',
  noSummary: 'No summary was written for this lesson.',
  lessonFeedback: 'Teacher’s feedback',
  noLessonFeedback: 'No feedback was written for this lesson.',
  noHomework: 'No homework for this lesson.',
  homeworkInstructions: 'What to do',
  notChecked: 'Not checked yet',
  mark: 'Mark',
  notMarked: 'Not marked yet',
  homeworkDone: '{done} of {total} done',
  done: 'Done',
  notDone: 'Not done',
  noRecords:
    'This report has no class details. Contact EASY Learning Center if you expected some.',
  reportGone: 'This report is no longer shared. Go back and pull to refresh.',
  back: 'Back',
  invoice: 'Invoice',
  invoiceFor: 'What this is for',
  invoiceClasses: 'Class',
  invoiceMonths: 'Months',
  invoiceItems: 'Items',
  subtotal: 'Subtotal',
  discount: 'Discount',
  rounding: 'Rounding',
  total: 'Total',
  amountPaid: 'Paid',
  remaining: 'Still to pay',
  issued: 'Issued',
  paidOn: 'Paid on',
  reference: 'Invoice number',
  viewReceipt: 'View e-receipt',
  invoiceGone: 'This invoice is no longer shared. Go back and pull to refresh.',
  receipt: 'E-receipt',
  receiptTitle: 'Payment receipt',
  student: 'Student',
  phone: 'Phone',
  shareReceipt: 'Share receipt',
  receiptNote:
    'Confirms the center received this payment. It is not a tax (VAT) invoice.',
  notifications: 'Notifications',
  unreadNotifications: 'Notifications, {count} unread',
  markAllRead: 'Mark all as read',
  unread: 'Unread',
  noNotices: 'No notifications yet',
  noNoticesBody:
    'New reports, grades, invoices and messages from the center appear here.',
  alertsTitle: 'Get alerts on this phone',
  alertsBody:
    'Alerts say only what kind of update it is, never a name, mark or amount.',
  alertsTurnOn: 'Turn on alerts',
  alertsOff: 'Alerts are turned off for this app in your phone’s settings.',
  openSettings: 'Open settings',
  noticeReport: 'New report',
  noticeReportUpdated: 'Report updated',
  noticeReports: '{count} new reports',
  noticeReportsUpdated: '{count} reports updated',
  noticeDaily: 'New daily report',
  noticeDailyUpdated: 'Daily report updated',
  noticeDailies: '{count} new daily reports',
  noticeDailiesUpdated: '{count} daily reports updated',
  noticeGrade: 'New grade',
  noticeGradeUpdated: 'Grade updated',
  noticeGrades: '{count} new grades',
  noticeGradesUpdated: '{count} grades updated',
  noticeInvoice: 'New invoice',
  noticeInvoiceUpdated: 'Invoice updated',
  noticeInvoices: '{count} new invoices',
  noticeInvoicesUpdated: '{count} invoices updated',
  announcement: 'Message from the center',
} as const;

export type StringKey = keyof typeof en;

const vi: Record<StringKey, string> = {
  appName: 'EASY Learning Center',
  poweredBy: 'Vận hành bởi Tuturuuu',
  signInTitle: 'Đăng nhập phụ huynh',
  signInSubtitle:
    'Dùng tài khoản Tuturuuu đã liên kết với con bạn tại EASY Learning Center.',
  email: 'Email',
  password: 'Mật khẩu',
  emailInvalid: 'Nhập địa chỉ email hợp lệ.',
  passwordRequired: 'Nhập mật khẩu.',
  signIn: 'Đăng nhập',
  useCodeInstead: 'Gửi mã đăng nhập qua email',
  usePasswordInstead: 'Đăng nhập bằng mật khẩu',
  sendCode: 'Gửi mã',
  codeSent: 'Nếu {email} đã được đăng ký, mã 6 chữ số sẽ sớm được gửi đến.',
  code: 'Mã đăng nhập',
  codeInvalid: 'Nhập mã 6 chữ số.',
  verifyCode: 'Xác minh và đăng nhập',
  changeEmail: 'Dùng email khác',
  retryAfter: 'Thử quá nhiều lần. Vui lòng thử lại sau {seconds} giây.',
  retryAfterMinutes: 'Thử quá nhiều lần. Vui lòng thử lại sau {minutes} phút.',
  retryAfterHours: 'Thử quá nhiều lần. Vui lòng thử lại sau {hours} giờ.',
  securityChecking: 'Đang kiểm tra bảo mật nhanh…',
  securityCheckTitle: 'Kiểm tra bảo mật',
  securityCheckBody:
    'Hoàn tất bước kiểm tra này để tiếp tục đăng nhập. Bước này giúp bảo vệ tài khoản khỏi các lần đăng nhập tự động.',
  securityCheckFailed:
    'Không thể hoàn tất kiểm tra bảo mật. Hãy thử lại để nhận lượt kiểm tra mới.',
  securityCheckCancelled:
    'Đã hủy kiểm tra bảo mật. Chưa có gì được gửi. Nhấn nút để thử lại.',
  securityCheckRejected:
    'Kiểm tra bảo mật đã hết hạn hoặc không được chấp nhận. Hãy thử lại để nhận lượt kiểm tra mới.',
  signInFailed: 'Đăng nhập thất bại. Kiểm tra thông tin và thử lại.',
  codeMissing:
    'Không nhận được mã? Bạn có thể yêu cầu mã mới sớm nhất sau 15 phút hoặc liên hệ EASY Learning Center để được hỗ trợ.',
  contactHelp:
    'Email chưa được đăng ký tại EASY Learning Center? Hãy liên hệ trung tâm để được hỗ trợ.',
  mfaTitle: 'Xác minh hai bước',
  mfaBody: 'Nhập mã 6 chữ số từ ứng dụng xác thực của tài khoản {email}.',
  mfaCode: 'Mã xác thực',
  mfaVerify: 'Xác minh và tiếp tục',
  mfaCancel: 'Hủy và đăng xuất',
  mfaInvalid:
    'Mã không đúng. Nhập mã hiện tại trong ứng dụng xác thực của bạn.',
  mfaRequired:
    'Tài khoản này cần một bước xác minh mà ứng dụng chưa hỗ trợ, ví dụ thiết lập ứng dụng xác thực. Hãy hoàn tất trong ứng dụng Tuturuuu rồi đăng nhập lại tại đây.',
  configMissing: 'Bản dựng chưa được cấu hình. Thiếu: {names}.',
  grades: 'Điểm',
  invoices: 'Hóa đơn',
  child: 'Con',
  switchChild: 'Đổi học viên',
  noChildren: 'Chưa liên kết học viên',
  noChildrenBody:
    'Hãy nhờ EASY Learning Center liên kết tài khoản của bạn với con, sau đó kéo xuống để làm mới.',
  noGrades: 'Chưa có điểm',
  noInvoices: 'Không có hóa đơn',
  invoicesIncomplete: 'Một số hóa đơn không hiển thị được.',
  checkInvoices: 'Liên hệ EASY Learning Center để xác nhận số tiền.',
  retryAccess:
    'Hãy thử lại. Nếu vẫn gặp lỗi, hãy đăng xuất rồi đăng nhập lại hoặc liên hệ EASY Learning Center.',
  loadFailed: 'Không thể tải trang này.',
  notAuthorized:
    'Bạn không có quyền xem học viên này. Vui lòng liên hệ EASY Learning Center.',
  sessionExpired: 'Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.',
  retry: 'Thử lại',
  offline: 'Bạn đang ngoại tuyến. Kiểm tra kết nối và thử lại.',
  signOut: 'Đăng xuất',
  signOutConfirm:
    'Đăng xuất khỏi EASY Learning Center? Phiên đăng nhập trên thiết bị này sẽ kết thúc.',
  signOutUnconfirmed:
    'Bạn đã đăng xuất trên thiết bị này, nhưng chúng tôi không thể kết nối đến máy chủ để xác nhận.',
  signOutIncomplete:
    'Thiết bị này không thể xóa thông tin đăng nhập đã lưu, nên ứng dụng có thể mở lại ở trạng thái đã đăng nhập. Hãy đăng nhập rồi đăng xuất lại khi có mạng. Nếu vẫn thấy thông báo này, hãy gỡ cài đặt ứng dụng.',
  cancel: 'Hủy',
  settings: 'Cài đặt',
  account: 'Tài khoản',
  theme: 'Giao diện',
  system: 'Hệ thống',
  light: 'Sáng',
  dark: 'Tối',
  demoNotice: 'Bản thử nghiệm • Dữ liệu giả lập',
  openDemo: 'Xem gia đình mẫu',
  sampleNotice:
    'Mọi thông tin ở đây đều là ví dụ, không phải của gia đình có thật.',
  leaveSample: 'Đóng gia đình mẫu',
  versionBuild: 'Phiên bản {version} (bản dựng {build})',
  preferenceFailed: 'Không thể lưu lựa chọn này trên điện thoại.',
  close: 'Đóng',
  loading: 'Đang tải',
  language: 'Ngôn ngữ',
  paid: 'Đã thanh toán',
  unpaid: 'Chưa thanh toán',
  signedInAs: 'Đăng nhập với {email}',
  privacyPolicy: 'Chính sách quyền riêng tư',
  termsOfUse: 'Điều khoản sử dụng',
  forbidden: 'Truy cập bị từ chối.',
  notFound:
    'Học viên này không còn liên kết với tài khoản của bạn. Vui lòng liên hệ EASY Learning Center.',
  rateLimited: 'Quá nhiều yêu cầu. Vui lòng chờ một lát rồi thử lại.',
  invalidRequest: 'Yêu cầu này gặp sự cố.',
  unavailable:
    'EASY Learning Center tạm thời không khả dụng. Vui lòng thử lại sau.',
  partial: 'Đã trả một phần',
  paidOf: 'Đã trả {paid} / {amount}',
  published: 'Đăng ngày {date}',
  reports: 'Báo cáo',
  noReports: 'Chưa có báo cáo',
  monthlyReports: 'Hàng tháng',
  dailyReports: 'Hàng ngày',
  noDailyReports: 'Chưa có báo cáo ngày',
  homeworkIsDone: 'Đã làm BTVN',
  homeworkIsNotDone: 'Chưa làm BTVN',
  overallScore: 'Điểm tổng kết',
  scoreTrend: 'Điểm tổng kết theo tháng',
  scoreUp: 'Tăng {by} so với {month}',
  scoreDown: 'Giảm {by} so với {month}',
  scoreSame: 'Bằng {month}',
  attendedOf: '{attended}/{total} buổi học',
  overview: 'Tổng quan',
  teacherComment: 'Nhận xét của giáo viên',
  attendance: 'Chuyên cần',
  present: 'Có mặt',
  late: 'Đi muộn',
  absent: 'Vắng',
  marks: 'Bài kiểm tra và điểm',
  test: 'Bài kiểm tra',
  lessons: 'Buổi học',
  lesson: 'Buổi học',
  homework: 'Bài tập về nhà',
  lessonSummary: 'Nội dung buổi học',
  noSummary: 'Buổi học này chưa có nội dung tóm tắt.',
  lessonFeedback: 'Nhận xét của giáo viên',
  noLessonFeedback: 'Buổi học này chưa có nhận xét.',
  noHomework: 'Buổi học này không có bài tập về nhà.',
  homeworkInstructions: 'Yêu cầu',
  notChecked: 'Chưa kiểm tra',
  mark: 'Điểm',
  notMarked: 'Chưa chấm điểm',
  homeworkDone: 'Đã làm {done}/{total}',
  done: 'Đã làm',
  notDone: 'Chưa làm',
  noRecords:
    'Báo cáo này chưa có chi tiết lớp học. Liên hệ EASY Learning Center nếu bạn cần thêm thông tin.',
  reportGone:
    'Báo cáo này không còn được chia sẻ. Hãy quay lại và kéo xuống để làm mới.',
  back: 'Quay lại',
  invoice: 'Hóa đơn',
  invoiceFor: 'Nội dung thu',
  invoiceClasses: 'Lớp',
  invoiceMonths: 'Tháng học',
  invoiceItems: 'Các khoản',
  subtotal: 'Tạm tính',
  discount: 'Giảm giá',
  rounding: 'Làm tròn',
  total: 'Tổng cộng',
  amountPaid: 'Đã trả',
  remaining: 'Còn phải trả',
  issued: 'Ngày lập',
  paidOn: 'Ngày thanh toán',
  reference: 'Mã hóa đơn',
  viewReceipt: 'Xem biên nhận điện tử',
  invoiceGone:
    'Hóa đơn này không còn được chia sẻ. Hãy quay lại và kéo xuống để làm mới.',
  receipt: 'Biên nhận điện tử',
  receiptTitle: 'Biên nhận thanh toán',
  student: 'Học viên',
  phone: 'Điện thoại',
  shareReceipt: 'Chia sẻ biên nhận',
  receiptNote:
    'Xác nhận trung tâm đã nhận khoản thanh toán này. Đây không phải hóa đơn thuế (VAT).',
  notifications: 'Thông báo',
  unreadNotifications: 'Thông báo, {count} chưa đọc',
  markAllRead: 'Đánh dấu tất cả đã đọc',
  unread: 'Chưa đọc',
  noNotices: 'Chưa có thông báo',
  noNoticesBody:
    'Báo cáo, điểm, hóa đơn mới và tin nhắn từ trung tâm sẽ hiện ở đây.',
  alertsTitle: 'Nhận thông báo trên điện thoại',
  alertsBody:
    'Thông báo chỉ cho biết loại cập nhật, không hiện tên, điểm hay số tiền.',
  alertsTurnOn: 'Bật thông báo',
  alertsOff: 'Thông báo của ứng dụng đang tắt trong phần cài đặt điện thoại.',
  openSettings: 'Mở cài đặt',
  noticeReport: 'Báo cáo mới',
  noticeReportUpdated: 'Báo cáo được cập nhật',
  noticeReports: '{count} báo cáo mới',
  noticeReportsUpdated: '{count} báo cáo được cập nhật',
  noticeDaily: 'Báo cáo ngày mới',
  noticeDailyUpdated: 'Báo cáo ngày được cập nhật',
  noticeDailies: '{count} báo cáo ngày mới',
  noticeDailiesUpdated: '{count} báo cáo ngày được cập nhật',
  noticeGrade: 'Điểm mới',
  noticeGradeUpdated: 'Điểm được cập nhật',
  noticeGrades: '{count} điểm mới',
  noticeGradesUpdated: '{count} điểm được cập nhật',
  noticeInvoice: 'Hóa đơn mới',
  noticeInvoiceUpdated: 'Hóa đơn được cập nhật',
  noticeInvoices: '{count} hóa đơn mới',
  noticeInvoicesUpdated: '{count} hóa đơn được cập nhật',
  announcement: 'Tin nhắn từ trung tâm',
};

export const strings = { en, vi } satisfies Record<
  string,
  Record<StringKey, string>
>;

export type Language = keyof typeof strings;
export const supportedLanguages = Object.keys(strings) as Language[];

export type Translate = (
  key: StringKey,
  args?: Record<string, string>
) => string;

/** The first of the device's preferred languages the app has, or English. */
export function resolveLanguage(
  locales: readonly { languageCode: string | null }[]
): Language {
  return (
    locales.map(({ languageCode }) => languageCode).find(isLanguage) ?? 'en'
  );
}

const isLanguage = (code: string | null): code is Language =>
  supportedLanguages.some((language) => language === code);

/** Looks up a key, replacing `{name}` placeholders from the arguments. */
export function translator(language: Language): Translate {
  return (key, args = {}) => {
    let text: string = strings[language][key];
    for (const [name, value] of Object.entries(args)) {
      text = text.split(`{${name}}`).join(value);
    }
    return text;
  };
}

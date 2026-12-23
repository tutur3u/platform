import 'package:flutter/widgets.dart';

/// English and Vietnamese UI strings.
///
/// Kept as plain maps so a missing key fails the parity test instead of
/// rendering an empty label.
class AppStrings {
  const AppStrings(this.locale);

  factory AppStrings.of(BuildContext context) =>
      Localizations.of<AppStrings>(context, AppStrings) ??
      const AppStrings(Locale('en'));

  final Locale locale;

  static const supportedLocales = [Locale('en'), Locale('vi')];

  static const delegate = _AppStringsDelegate();

  static const Map<String, Map<String, String>> values = {
    'en': {
      'appName': 'EASY Learning Center',
      'poweredBy': 'Powered by Tuturuuu',
      'signInTitle': 'Parent sign in',
      'signInSubtitle':
          'Use the Tuturuuu account linked to your child at EASY '
          'Learning Center.',
      'email': 'Email',
      'password': 'Password',
      'emailInvalid': 'Enter a valid email address.',
      'passwordRequired': 'Enter your password.',
      'signIn': 'Sign in',
      'useCodeInstead': 'Email me a sign-in code instead',
      'usePasswordInstead': 'Sign in with a password instead',
      'sendCode': 'Send code',
      'codeSent': 'We sent a 6-digit code to {email}.',
      'code': 'Sign-in code',
      'codeInvalid': 'Enter the 6-digit code.',
      'verifyCode': 'Verify and sign in',
      'changeEmail': 'Use a different email',
      'retryAfter':
          'Too many attempts. Try again in {seconds} '
          'seconds.',
      'securityChecking': 'Running a quick security check…',
      'securityCheckTitle': 'Security check',
      'securityCheckBody':
          'Complete this check to continue signing in. It keeps your '
          'account safe from automated sign-in attempts.',
      'securityCheckFailed':
          'The security check could not finish. Try again for a new '
          'check.',
      'securityCheckCancelled':
          'Security check cancelled. Nothing was sent. Tap the button '
          'to try again.',
      'securityCheckRejected':
          'The security check expired or was not accepted. Try again '
          'for a new check.',
      'signInFailed':
          'Sign-in failed. Check your details and try '
          'again.',
      'contactHelp':
          'Email not registered with EASY Learning Center? Contact the '
          'center for help.',
      'emailNotRegistered':
          'This email is not registered. Contact EASY Learning Center for '
          'help.',
      'copied': 'Copied {value}',
      'mfaTitle': 'Two-step verification',
      'mfaBody':
          'Enter the 6-digit code from the authenticator app for {email}.',
      'mfaCode': 'Authenticator code',
      'mfaVerify': 'Verify and continue',
      'mfaCancel': 'Cancel and sign out',
      'mfaInvalid':
          'That code did not work. Enter the current code from your '
          'authenticator app.',
      'mfaRequired':
          'This account needs a verification step this app cannot '
          'complete, such as setting up an authenticator. Finish it in '
          'the Tuturuuu app, then sign in here.',
      'configMissing':
          'This build is not configured. Missing: '
          '{names}.',
      'results': 'Results',
      'grades': 'Grades',
      'feedback': 'Feedback',
      'invoices': 'Invoices',
      'child': 'Child',
      'switchChild': 'Switch child',
      'noChildren': 'No linked children yet',
      'noChildrenBody':
          'Ask EASY Learning Center to link your account to your '
          'child, then pull to refresh.',
      'noResults': 'No results yet',
      'noGrades': 'No grades yet',
      'noFeedback': 'No feedback or comments yet',
      'noInvoices': 'No invoices',
      'invoicesIncomplete': 'Some invoices couldn’t be shown.',
      'checkInvoices': 'Contact EASY Learning Center to confirm the amounts.',
      'retryAccess':
          'Try again. If this keeps happening, sign out and sign back in '
          'or contact EASY Learning Center.',
      'loadFailed': 'Could not load this page.',
      'notAuthorized':
          'You are not authorized to view this child. Contact EASY '
          'Learning Center.',
      'sessionExpired': 'Your session ended. Please sign in again.',
      'retry': 'Try again',
      'offline':
          'You are offline. Check your connection and try '
          'again.',
      'signOut': 'Sign out',
      'signOutConfirm':
          'Sign out of EASY Learning Center? Your session on this '
          'device ends.',
      'cancel': 'Cancel',
      'language': 'Language',
      'paid': 'Paid',
      'unpaid': 'Unpaid',
      'signedInAs': 'Signed in as {email}',
      'forbidden': 'Access was refused.',
      'notFound':
          'This child is no longer linked to your account. Contact '
          'EASY Learning Center.',
      'rateLimited':
          'Too many requests. Please wait a moment and '
          'try again.',
      'invalidRequest': 'Something went wrong with this request.',
      'unavailable':
          'EASY Learning Center is unavailable right now. Try again soon.',
      'partial': 'Partly paid',
      'paidOf': 'Paid {paid} of {amount}',
      'published': 'Published {date}',
      'result': 'Result',
      'grade': 'Grade',
    },
    'vi': {
      'appName': 'EASY Learning Center',
      'poweredBy': 'Vận hành bởi Tuturuuu',
      'signInTitle': 'Đăng nhập phụ huynh',
      'signInSubtitle':
          'Dùng tài khoản Tuturuuu đã liên kết với con bạn tại EASY '
          'Learning Center.',
      'email': 'Email',
      'password': 'Mật khẩu',
      'emailInvalid': 'Nhập địa chỉ email hợp lệ.',
      'passwordRequired': 'Nhập mật khẩu.',
      'signIn': 'Đăng nhập',
      'useCodeInstead': 'Gửi mã đăng nhập qua email',
      'usePasswordInstead': 'Đăng nhập bằng mật khẩu',
      'sendCode': 'Gửi mã',
      'codeSent': 'Chúng tôi đã gửi mã 6 chữ số đến {email}.',
      'code': 'Mã đăng nhập',
      'codeInvalid': 'Nhập mã 6 chữ số.',
      'verifyCode': 'Xác minh và đăng nhập',
      'changeEmail': 'Dùng email khác',
      'retryAfter':
          'Thử quá nhiều lần. Vui lòng thử lại sau '
          '{seconds} giây.',
      'securityChecking': 'Đang kiểm tra bảo mật nhanh…',
      'securityCheckTitle': 'Kiểm tra bảo mật',
      'securityCheckBody':
          'Hoàn tất bước kiểm tra này để tiếp tục đăng nhập. Bước này '
          'giúp bảo vệ tài khoản khỏi các lần đăng nhập tự động.',
      'securityCheckFailed':
          'Không thể hoàn tất kiểm tra bảo mật. Hãy thử lại để nhận '
          'lượt kiểm tra mới.',
      'securityCheckCancelled':
          'Đã hủy kiểm tra bảo mật. Chưa có gì được gửi. Nhấn nút để '
          'thử lại.',
      'securityCheckRejected':
          'Kiểm tra bảo mật đã hết hạn hoặc không được chấp nhận. Hãy '
          'thử lại để nhận lượt kiểm tra mới.',
      'signInFailed':
          'Đăng nhập thất bại. Kiểm tra thông tin và '
          'thử lại.',
      'contactHelp':
          'Email chưa được đăng ký tại EASY Learning Center? Hãy liên hệ '
          'trung tâm để được hỗ trợ.',
      'emailNotRegistered':
          'Email này chưa được đăng ký. Hãy liên hệ EASY Learning Center '
          'để được hỗ trợ.',
      'copied': 'Đã sao chép {value}',
      'mfaTitle': 'Xác minh hai bước',
      'mfaBody':
          'Nhập mã 6 chữ số từ ứng dụng xác thực của tài '
          'khoản {email}.',
      'mfaCode': 'Mã xác thực',
      'mfaVerify': 'Xác minh và tiếp tục',
      'mfaCancel': 'Hủy và đăng xuất',
      'mfaInvalid':
          'Mã không đúng. Nhập mã hiện tại trong ứng dụng xác thực của '
          'bạn.',
      'mfaRequired':
          'Tài khoản này cần một bước xác minh mà ứng dụng chưa hỗ '
          'trợ, ví dụ thiết lập ứng dụng xác thực. Hãy hoàn tất trong '
          'ứng dụng Tuturuuu rồi đăng nhập lại tại đây.',
      'configMissing': 'Bản dựng chưa được cấu hình. Thiếu: {names}.',
      'results': 'Kết quả',
      'grades': 'Điểm',
      'feedback': 'Nhận xét',
      'invoices': 'Hóa đơn',
      'child': 'Con',
      'switchChild': 'Đổi học viên',
      'noChildren': 'Chưa liên kết học viên',
      'noChildrenBody':
          'Hãy nhờ EASY Learning Center liên kết tài khoản của bạn với '
          'con, sau đó kéo xuống để làm mới.',
      'noResults': 'Chưa có kết quả',
      'noGrades': 'Chưa có điểm',
      'noFeedback': 'Chưa có nhận xét',
      'noInvoices': 'Không có hóa đơn',
      'invoicesIncomplete': 'Một số hóa đơn không hiển thị được.',
      'checkInvoices': 'Liên hệ EASY Learning Center để xác nhận số tiền.',
      'retryAccess':
          'Hãy thử lại. Nếu vẫn gặp lỗi, hãy đăng xuất rồi đăng nhập lại '
          'hoặc liên hệ EASY Learning Center.',
      'loadFailed': 'Không thể tải trang này.',
      'notAuthorized':
          'Bạn không có quyền xem học viên này. Vui lòng liên hệ EASY '
          'Learning Center.',
      'sessionExpired':
          'Phiên đăng nhập đã hết. Vui lòng đăng '
          'nhập lại.',
      'retry': 'Thử lại',
      'offline': 'Bạn đang ngoại tuyến. Kiểm tra kết nối và thử lại.',
      'signOut': 'Đăng xuất',
      'signOutConfirm':
          'Đăng xuất khỏi EASY Learning Center? Phiên đăng nhập trên '
          'thiết bị này sẽ kết thúc.',
      'cancel': 'Hủy',
      'language': 'Ngôn ngữ',
      'paid': 'Đã thanh toán',
      'unpaid': 'Chưa thanh toán',
      'signedInAs': 'Đăng nhập với {email}',
      'forbidden': 'Truy cập bị từ chối.',
      'notFound':
          'Học viên này không còn liên kết với tài khoản của bạn. Vui '
          'lòng liên hệ EASY Learning Center.',
      'rateLimited':
          'Quá nhiều yêu cầu. Vui lòng chờ một lát rồi '
          'thử lại.',
      'invalidRequest': 'Yêu cầu này gặp sự cố.',
      'unavailable':
          'EASY Learning Center tạm thời không khả dụng. Vui lòng thử '
          'lại sau.',
      'partial': 'Đã trả một phần',
      'paidOf': 'Đã trả {paid} / {amount}',
      'published': 'Đăng ngày {date}',
      'result': 'Kết quả',
      'grade': 'Điểm',
    },
  };

  String get languageCode =>
      values.containsKey(locale.languageCode) ? locale.languageCode : 'en';

  /// Looks up [key], replacing `{name}` placeholders from [args].
  String t(String key, [Map<String, String> args = const {}]) {
    var text = values[languageCode]![key] ?? values['en']![key] ?? key;
    args.forEach((name, value) => text = text.replaceAll('{$name}', value));
    return text;
  }
}

class _AppStringsDelegate extends LocalizationsDelegate<AppStrings> {
  const _AppStringsDelegate();

  @override
  bool isSupported(Locale locale) =>
      AppStrings.values.containsKey(locale.languageCode);

  @override
  Future<AppStrings> load(Locale locale) async => AppStrings(locale);

  @override
  bool shouldReload(_AppStringsDelegate old) => false;
}

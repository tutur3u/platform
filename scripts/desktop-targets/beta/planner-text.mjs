// Preserve the on-disk folder name. Recovery must use the original system
// account, and exported copies can be read without its protected key.
export function plannerText(source, system) {
  return source
    .replaceAll('this Mac', 'this computer')
    .replaceAll('This Mac’s', 'This computer’s')
    .replaceAll('web and Mac', 'web and computer')
    .replaceAll('web và Mac', 'web và máy tính')
    .replaceAll('máy Mac', 'máy tính')
    .replaceAll('your Mac password', 'your account password')
    .replaceAll('a new Mac', 'a new computer')
    .replaceAll('the Mac', 'the computer')
    .replace(
      /'Restart Tuturuuu\. If macOS [^\n]+/u,
      "'Unlock your account’s password store, then restart Tuturuuu.',"
    )
    .replace(
      /'Hãy khởi động lại Tuturuuu\. Nếu macOS [^\n]+/u,
      "'Hãy mở khóa kho mật khẩu của tài khoản rồi khởi động lại Tuturuuu.',"
    )
    .replace(
      /'Restart Tuturuuu\.[^\n]*Finder\.',/u,
      "'Quit Tuturuuu and open it from the applications menu.',"
    )
    .replace(
      /'Hãy khởi động lại Tuturuuu\.[^\n]*Finder\.',/u,
      "'Thoát Tuturuuu rồi mở lại từ trình đơn ứng dụng.',"
    )
    .replace(
      /'macOS keeps the key [^\n]+/u,
      "'Open the planner on the original computer with the account that protected its key. Export a copy from there if possible.',"
    )
    .replace(
      /'macOS giữ khóa [^\n]+/u,
      "'Hãy mở sổ trên máy tính ban đầu bằng tài khoản đã bảo vệ khóa rồi xuất một bản sao nếu có thể.',"
    )
    .replaceAll('macOS', system)
    .replace('Use Time Machine', 'Use a backup')
    .replace('Dùng Time Machine', 'Dùng bản sao lưu')
    .replace('with Time Machine', 'from a backup')
    .replace('bằng Time Machine', 'từ bản sao lưu')
    .replace('Open Time Machine,', 'Open your backup,')
    .replace('Mở Time Machine,', 'Mở bản sao lưu,')
    .replace(
      ' A Time Machine backup holds the planner and its key: it helps only together with your account password, and anyone who has both can read your planner.',
      ' Keep the exported file private.'
    )
    .replace(
      / Bản sao lưu Time Machine chứa cả sổ lẫn khóa:[^\x60]+/u,
      ' Hãy giữ kín tệp đã xuất.'
    )
    .replace('and Time Machine backups', 'and separate backups')
    .replace('bản sao lưu Time Machine', 'bản sao lưu riêng')
    .replaceAll('Time Machine may have', 'A backup may have')
    .replaceAll('Time Machine có thể', 'Bản sao lưu có thể');
}

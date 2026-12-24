/** Every visible word of the notice, and where it leads. A signed notice only chooses between `moved.stays` and `moved.move`. */
export const MOVED_ADDRESS = 'https://tuturuuu.com/download';

export const enMoved = {
  'moved.line': 'Lumen is now part of Tuturuuu. New features will come there. '
    + 'Lumen 0.7.0 is the last version with new features. After it, Lumen still gets repairs for security and data.',
  'moved.stays': 'Your data stays in Lumen for now. Moving it comes later.',
  'moved.move': 'You can move your data there.',
  'moved.get': 'Get Tuturuuu',
  'moved.later': 'Later',
};

export const viMoved: Record<keyof typeof enMoved, string> = {
  'moved.line': 'Lumen nay là một phần của Tuturuuu. Các tính năng mới sẽ có ở đó. '
    + 'Lumen 0.7.0 là phiên bản cuối cùng có tính năng mới. Sau đó, Lumen vẫn được sửa lỗi về bảo mật và dữ liệu.',
  'moved.stays': 'Dữ liệu của bạn hiện vẫn ở trong Lumen. Việc chuyển dữ liệu sẽ có sau.',
  'moved.move': 'Bạn có thể chuyển dữ liệu sang đó.',
  'moved.get': 'Tải Tuturuuu',
  'moved.later': 'Để sau',
};

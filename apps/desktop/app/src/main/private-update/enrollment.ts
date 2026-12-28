export type UpdateBlock = 'chooser' | 'draft' | 'computer' | 'engine';

const messages = {
  window: [
    'Open the main Canary window to enroll this Mac.',
    'Mở cửa sổ chính của Canary để đăng ký máy Mac này.',
  ],
  busy: [
    'Wait for the current update check or enrollment to finish.',
    'Đợi quá trình kiểm tra cập nhật hoặc đăng ký hoàn tất.',
  ],
  startup: [
    'Canary has not confirmed a successful startup yet.',
    'Canary chưa xác nhận khởi động thành công.',
  ],
  locked: [
    'Unlock Canary to enroll this Mac.',
    'Mở khóa Canary để đăng ký máy Mac này.',
  ],
  question: [
    'Answer the open dialog before enrolling this Mac.',
    'Trả lời hộp thoại đang mở trước khi đăng ký máy Mac này.',
  ],
  chooser: [
    'Choose how to start Canary before enrolling this Mac.',
    'Chọn cách bắt đầu dùng Canary trước khi đăng ký máy Mac này.',
  ],
  draft: [
    'An unsent draft is blocking enrollment.',
    'Bản nháp chưa gửi đang ngăn việc đăng ký.',
  ],
  computer: [
    'Computer control is preventing enrollment.',
    'Tính năng điều khiển máy tính đang ngăn việc đăng ký.',
  ],
  engine: [
    'Canary cannot confirm that Lumen is idle.',
    'Canary chưa thể xác nhận Lumen đang rảnh.',
  ],
} as const;

export function enrollmentReason(state: {
  locked: boolean;
  question: boolean;
  window: boolean;
  busy: boolean;
  proven: boolean;
  blocked: () => UpdateBlock | false;
}): keyof typeof messages | false {
  if (state.locked) return 'locked';
  if (state.question) return 'question';
  if (!state.window) return 'window';
  if (state.busy) return 'busy';
  if (!state.proven) return 'startup';
  return state.blocked();
}

export function enrollmentMessage(reason: keyof typeof messages, vi: boolean) {
  return messages[reason][vi ? 1 : 0];
}

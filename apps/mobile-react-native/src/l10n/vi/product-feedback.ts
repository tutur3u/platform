import type { enProductFeedback } from '../en/product-feedback';

export const viProductFeedback = {
  feedbackSubject: 'Tiêu đề',
  feedbackDetails: 'Chi tiết',
  feedbackAttach: 'Đính kèm ảnh',
  feedbackMediaSelected: 'Đã đính kèm ảnh',
  feedbackRemoveMedia: 'Xóa ảnh đính kèm',
  feedbackMediaLimit: 'Chọn một ảnh PNG, JPEG hoặc WebP tối đa 2 MB.',
  feedbackSend: 'Gửi phản hồi',
  feedbackSending: 'Đang gửi…',
  feedbackSent: 'Đã nhận phản hồi. Mã xác nhận:',
  feedbackFailure:
    'Chưa thể xác nhận phản hồi. Giữ màn hình này và kiểm tra mã xác nhận ban đầu trước khi thử lại.',
  feedbackVerification: 'Hoàn tất kiểm tra bảo mật để gửi phản hồi.',
  feedbackLimited: 'Đã đạt giới hạn phản hồi. Vui lòng thử lại sau.',
  feedbackPending:
    'Một lần gửi trước chưa được xác nhận. Kiểm tra mã ban đầu; chưa có mã xác nhận không có nghĩa là gửi thất bại.',
  feedbackCheckReceipt: 'Kiểm tra mã ban đầu',
  feedbackRetry: 'Gửi lại cùng phản hồi',
  feedbackEditRejected: 'Sửa phản hồi bị từ chối',
  feedbackSubjectRequired: 'Nhập tiêu đề từ 1–160 ký tự.',
  feedbackDetailsRequired: 'Nhập chi tiết từ 1–8000 ký tự.',
  feedbackSubjectPlaceholder: 'Ví dụ: Lịch không đồng bộ khi dùng Wi-Fi',
  feedbackDetailsPlaceholder:
    'Chuyện gì đã xảy ra, bạn mong đợi điều gì và các bước để tái hiện.',
  feedbackIntro:
    'Hãy cho chúng tôi biết điều gì ổn và điều gì chưa ổn. Chỉ đội ngũ Tuturuuu đọc góp ý của bạn.',
  feedbackYourFeedback: 'Góp ý của bạn',
  feedbackDetailsHelper: 'Không ghi mật khẩu hoặc thông tin bí mật khác.',
  feedbackScreenshotGroup: 'Ảnh chụp màn hình (không bắt buộc)',
  feedbackAttachDescription: 'PNG, JPEG hoặc WebP, tối đa 2 MB',
} as const satisfies Record<keyof typeof enProductFeedback, string>;

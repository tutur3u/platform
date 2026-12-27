import type { enCloudIndex } from './en-cloud-index';

export const viCloudIndex: Record<keyof typeof enCloudIndex, string> = {
  'cloudIndex.title': "Tìm bản ghi liên quan bằng {company}",
  'cloudIndex.model': "Mô hình",
  'cloudIndex.records': "{n} bản ghi sẽ được gửi đến {company} ({host}) ngay bây giờ.",
  'cloudIndex.cost': "Chi phí {cost} với gói trả phí, và miễn phí với gói miễn phí.",
  'cloudIndex.later': "Sau đó, bản ghi mới, bản ghi thay đổi và mỗi câu hỏi trong Trò chuyện cũng được gửi đến đó. Khi bạn đổi tên bộ dữ liệu hoặc trường, các bản ghi trong đó được gửi lại.",
  'cloudIndex.end': "Để kết thúc, hãy chọn Tắt trong cùng danh sách hoặc xóa khóa. Nội dung đã gửi không thể thu hồi.",
  'cloudIndex.tier': "Với gói miễn phí, {company} dùng nội dung của bạn để cải thiện sản phẩm. Với gói trả phí thì không. Lumen không biết khóa của bạn thuộc gói nào.",
  'cloudIndex.terms': "Điều khoản",
  'cloudIndex.now': "Mô hình đang dùng vẫn hoạt động cho đến khi mọi bản ghi sẵn sàng.",
  'cloudIndex.key': "Hãy thêm khóa {name} trước.",
  'cloudIndex.addKey': "Thêm khóa",
  'cloudIndex.confirm': "Gửi đến {company}",
  'cloudIndex.next': "{name} sẽ được dùng khi mọi bản ghi sẵn sàng",
  'cloudIndex.stop': "Dừng",
  'cloudIndex.about': "khoảng {cost}",
  'cloudIndex.less': "dưới {cost}",
  'error.embeddings_consent_required': "Hãy xác nhận cho phép gửi bản ghi đến nhà cung cấp này trước. Chọn lại trong Cài đặt, Mô hình.",
  'error.embeddings_budget': "Bạn đã dùng hết ngân sách tháng này. Hãy tăng ngân sách trong Mức sử dụng hoặc đợi sang tháng sau.",
  'error.embeddings_budget_unknown': "Lumen chưa có tỷ giá cho ngân sách của bạn nên không gửi gì.",
};

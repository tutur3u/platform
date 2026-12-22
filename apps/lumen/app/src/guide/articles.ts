interface Article {
  id: string;
  title: { en: string; vi: string };
  body: { en: string; vi: string };
  target: string;
}

export const ARTICLES: Article[] = [
  {
    id: 'getting-started', target: 'data',
    title: { en: 'Start a workspace', vi: 'Bắt đầu sử dụng' },
    body: {
      en: 'Open **Guide → Set up Lumen** and pick a scenario or start with a blank dataset. The scenario creates sample records and links so you can explore Data, Graph, and Chat. Use **Add data** to bring in your own material.',
      vi: 'Mở **Hướng dẫn → Thiết lập Lumen**, rồi chọn tình huống hoặc tạo tập dữ liệu trống. Tình huống tạo sẵn bản ghi mẫu và liên kết để bạn khám phá Dữ liệu, Đồ thị và Trò chuyện. Dùng **Thêm dữ liệu** để nhập nội dung của bạn.',
    },
  },
  {
    id: 'local-models', target: 'embeddings',
    title: { en: 'Set up local models', vi: 'Thiết lập mô hình cục bộ' },
    body: {
      en: 'In **Settings → Local AI**, download and use **EmbeddingGemma 2**. Select **Index now** to make semantic related records and Chat ranking available. To use a local generation model, start Ollama or LM Studio, then pick a model and what it should be used for.',
      vi: 'Trong **Cài đặt → AI cục bộ**, tải và dùng **EmbeddingGemma 2**. Chọn **Lập chỉ mục** để tìm bản ghi liên quan theo ngữ nghĩa và xếp hạng nguồn trong Trò chuyện. Để tạo nội dung cục bộ, khởi động Ollama hoặc LM Studio rồi chọn mô hình và mục đích sử dụng.',
    },
  },
  {
    id: 'adding-data', target: 'import',
    title: { en: 'Add and review data', vi: 'Thêm và xem lại dữ liệu' },
    body: {
      en: 'Choose **Add data** on the Data page. Paste text, add public URLs, drop files, or generate fictional raw inputs. Choose a context lens and open the proposed fields. **Accept** saves a structured record. **Discard proposal** leaves the original available.',
      vi: 'Chọn **Thêm dữ liệu** trên trang Dữ liệu. Dán văn bản, thêm đường dẫn công khai, thả tệp hoặc tạo dữ liệu gốc giả lập. Chọn ngữ cảnh và mở các trường đề xuất. **Chấp nhận** lưu bản ghi có cấu trúc. **Bỏ đề xuất** vẫn giữ dữ liệu gốc.',
    },
  },
  {
    id: 'data', target: 'data',
    title: { en: 'Compare Raw and Processed', vi: 'So sánh dữ liệu gốc và đã xử lý' },
    body: {
      en: '**Raw** keeps original material and its source. In **Processed**, open **Compare**. Select a highlighted source passage to find its field, or select a field to locate its passage. A lens affects relevance and guides extraction. It can be changed before reprocessing.',
      vi: '**Dữ liệu gốc** giữ nội dung ban đầu và nguồn. Trong **Đã xử lý**, mở **So sánh**. Chọn đoạn văn được đánh dấu để tìm trường tương ứng, hoặc chọn trường để xem đoạn nguồn. Ngữ cảnh ảnh hưởng mức liên quan và hướng dẫn trích xuất. Bạn có thể đổi ngữ cảnh trước khi xử lý lại.',
    },
  },
  {
    id: 'versioning', target: 'graph',
    title: { en: 'Review versions and links', vi: 'Xem phiên bản và liên kết' },
    body: {
      en: 'Open a record’s **Version history** to compare a version with the one before it. Restoring creates a new version. On **Graph**, use the time slider or an as-of date. Set a comparison date to see links that were added or removed.',
      vi: 'Mở **Lịch sử phiên bản** của bản ghi để so sánh với phiên bản liền trước. Khôi phục tạo một phiên bản mới. Trên **Đồ thị**, dùng thanh thời gian hoặc chọn một ngày. Chọn ngày so sánh để xem liên kết được thêm hoặc bỏ.',
    },
  },
  {
    id: 'chat', target: 'chat',
    title: { en: 'Ask with source records', vi: 'Hỏi kèm bản ghi nguồn' },
    body: {
      en: 'Start a thread from **Chat**, or choose **Ask** in a dataset to scope a thread. Use the scope control to choose records or collections. Select a numbered citation to read the source without leaving Chat. You can edit and resend a question or regenerate an answer.',
      vi: 'Bắt đầu một cuộc trò chuyện hoặc chọn **Hỏi** trong tập dữ liệu để giới hạn phạm vi. Dùng bộ chọn phạm vi để chọn bản ghi hoặc bộ sưu tập. Chọn số trích dẫn để đọc nguồn ngay trong Trò chuyện. Bạn có thể sửa và gửi lại câu hỏi hoặc tạo lại câu trả lời.',
    },
  },
  {
    id: 'insights', target: 'insights',
    title: { en: 'Explore usage and storage', vi: 'Khám phá mức sử dụng và dung lượng' },
    body: {
      en: 'In **Insights**, choose a date range and group estimated model costs by day, week, or month. Storage lists dataset totals and large originals. **Data health** shows review backlog, older records, and relevance changes. Export the visible view for analysis elsewhere.',
      vi: 'Trong **Phân tích**, chọn khoảng ngày rồi nhóm chi phí mô hình ước tính theo ngày, tuần hoặc tháng. Dung lượng liệt kê số liệu theo tập dữ liệu và các tệp gốc lớn. **Tình trạng dữ liệu** hiển thị các mục cần xem lại, dữ liệu cũ và thay đổi về mức liên quan. Xuất chế độ xem để phân tích ở nơi khác.',
    },
  },
  {
    id: 'retention-audit', target: 'retention',
    title: { en: 'Review retention and audit', vi: 'Xem lưu giữ và nhật ký kiểm tra' },
    body: {
      en: 'In **Settings → Data and backups → Retention**, choose how long to retain each category. Review the count and export matching entries before confirming deletion. **Compact** reclaims unused database pages. In **Insights → Audit**, filter activity or verify the hash chain.',
      vi: 'Trong **Cài đặt → Dữ liệu và bản sao lưu → Lưu giữ**, chọn thời hạn cho từng nhóm. Xem số lượng và xuất các mục phù hợp trước khi xác nhận xóa. **Thu gọn** thu hồi các trang cơ sở dữ liệu trống. Trong **Phân tích → Nhật ký kiểm tra**, lọc hoạt động hoặc xác minh chuỗi băm.',
    },
  },
  {
    id: 'settings', target: 'settings',
    title: { en: 'Choose appearance and defaults', vi: 'Chọn giao diện và mặc định' },
    body: {
      en: 'Use **Settings → General** for language, density, light or dark appearance, and Sorbet palettes. **Models** holds provider access and default generation and Chat models. **Datasets** is where you can start a new dataset.',
      vi: 'Dùng **Cài đặt → Chung** để chọn ngôn ngữ, mật độ, giao diện sáng hoặc tối và bảng màu Sorbet. **Mô hình** quản lý nhà cung cấp và mô hình mặc định để tạo dữ liệu hoặc trò chuyện. Trong **Tập dữ liệu**, bạn có thể tạo tập dữ liệu mới.',
    },
  },
  {
    id: 'scenarios', target: 'scenarios',
    title: { en: 'Try a scenario', vi: 'Thử một tình huống' },
    body: {
      en: 'Choose CRM, project tracking, research, reading, recruiting, or a knowledge base in the setup flow. Each scenario comes with connected sample records, a default lens, and starting prompts. Use a blank dataset when your workflow needs different fields.',
      vi: 'Chọn CRM, theo dõi dự án, nghiên cứu, danh sách đọc, tuyển dụng hoặc cơ sở kiến thức trong phần thiết lập. Mỗi tình huống có bản ghi mẫu liên kết, ngữ cảnh mặc định và lời nhắc gợi ý. Tạo tập dữ liệu trống nếu quy trình của bạn cần các trường khác.',
    },
  },
  {
    id: 'credits', target: 'guide',
    title: { en: 'Credits', vi: 'Ghi công' },
    body: {
      en: 'Lumen, a research project by Tuturuuu.\n\nVõ Hoàng Phúc, Founder & CEO, Tuturuuu.',
      vi: 'Lumen, dự án nghiên cứu của Tuturuuu.\n\nVõ Hoàng Phúc, Founder & CEO, Tuturuuu.',
    },
  },
];

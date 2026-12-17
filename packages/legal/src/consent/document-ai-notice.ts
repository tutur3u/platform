import type { LegalDocument, LegalLocale } from '../types';
import { CONSENT_DOCUMENTS_DATE, CONSENT_DOCUMENTS_VERSION } from './dates';

const en: LegalDocument = {
  badge: 'Artificial Intelligence',
  effectiveDate: CONSENT_DOCUMENTS_DATE,
  footer:
    'Questions about AI features may be sent to privacy@tuturuuu.com. This notice requires legal review by Vietnamese counsel before final publication.',
  highlightedWord: 'Notice',
  kind: 'ai-notice',
  locale: 'en',
  publishedDate: CONSENT_DOCUMENTS_DATE,
  reviewRequired: true,
  sections: [
    {
      id: 'ai-interaction',
      icon: 'code',
      tone: 'cyan',
      title: 'When you are interacting with AI',
      content: `Mira and other Tuturuuu assistants are artificial intelligence systems, not people. This notice is given under Vietnam's Law on Artificial Intelligence No. 134/2025/QH15 and the EU AI Act where they apply.`,
    },
    {
      id: 'ai-choice',
      icon: 'shield',
      tone: 'purple',
      title: 'When AI features ask for permission',
      content: `On mobile and in connected apps, supported AI features ask for your permission before they send your content. You can turn that permission off at any time under **Settings › Mira** on the web or in the mobile app's settings. In a signed-in web browser, AI features do not ask first: content is sent to an AI provider when you use an AI feature, and some features, such as task search, use AI in the background. Some AI features also run automatically, without asking for that permission: mail labels when they are turned on for a mailbox, sorting of bank transfers when a workspace connects SePay, and scheduled reports when a workspace sets them to use AI. The content they send can include information about people who do not use Tuturuuu.`,
    },
    {
      id: 'ai-providers',
      icon: 'globe',
      tone: 'blue',
      title: 'Who processes your AI requests',
      content: `When you use an AI feature, the content it needs (such as your prompt, the files or meeting audio you include, and related workspace content) is sent to an AI provider, such as Google (Gemini), OpenAI or Anthropic, or another provider listed in the [Subprocessor Registry](/legal/subprocessors). These providers operate outside Vietnam, mainly in the United States, so this is a cross-border transfer.`,
    },
    {
      id: 'ai-limits',
      icon: 'scale',
      tone: 'amber',
      title: 'Accuracy and human review',
      content: `AI output can be wrong, incomplete or biased. Check it before you rely on it, and do not use it as the only basis for decisions about a person's education, employment, health, finances or legal rights. You may ask for a person to review an outcome that affects you at privacy@tuturuuu.com.`,
    },
    {
      id: 'ai-minors',
      icon: 'users',
      tone: 'rose',
      title: 'Young people',
      content: 'Tuturuuu does not check age before AI features run.',
    },
  ],
  summaryDescription:
    'How Tuturuuu uses artificial intelligence and your choices.',
  summaryRows: [
    {
      topic: 'Choice',
      summary:
        'On mobile and in connected apps, supported AI features ask first; web browsers and automatic mail labels do not.',
    },
    {
      topic: 'Providers',
      summary: 'Gemini, OpenAI, Anthropic and others, abroad.',
    },
    { topic: 'Review', summary: 'Check AI output; ask for human review.' },
  ],
  summaryTitle: 'AI at a glance',
  title: 'AI Use',
  version: CONSENT_DOCUMENTS_VERSION,
};

const vi: LegalDocument = {
  ...en,
  badge: 'Trí tuệ nhân tạo',
  footer:
    'Gửi câu hỏi về tính năng AI tới privacy@tuturuuu.com. Thông báo cần được rà soát pháp lý bởi luật sư Việt Nam trước khi công bố chính thức.',
  highlightedWord: 'sử dụng AI',
  locale: 'vi',
  sections: [
    {
      id: 'ai-interaction',
      icon: 'code',
      tone: 'cyan',
      title: 'Khi bạn tương tác với AI',
      content: `Mira và các trợ lý khác của Tuturuuu là hệ thống trí tuệ nhân tạo, không phải con người. Thông báo này được đưa ra theo Luật Trí tuệ nhân tạo số 134/2025/QH15 của Việt Nam và Đạo luật AI của EU khi áp dụng.`,
    },
    {
      id: 'ai-choice',
      icon: 'shield',
      tone: 'purple',
      title: 'Khi nào tính năng AI xin phép bạn',
      content: `Trên ứng dụng di động và ứng dụng đã kết nối, các tính năng AI được hỗ trợ sẽ xin phép bạn trước khi gửi nội dung. Bạn có thể tắt lựa chọn cho phép này bất cứ lúc nào tại **Cài đặt › Mira** trên web hoặc trong phần cài đặt của ứng dụng di động. Khi bạn đã đăng nhập trên trình duyệt web, tính năng AI không xin phép trước: nội dung được gửi tới nhà cung cấp AI khi bạn dùng một tính năng AI, và một số tính năng, như tìm kiếm trong danh sách công việc, chạy AI ở chế độ nền. Một số tính năng AI cũng tự động chạy mà không xin phép như trên: gắn nhãn thư khi được bật cho hộp thư, phân loại giao dịch chuyển khoản khi không gian làm việc kết nối SePay, và báo cáo định kỳ khi không gian làm việc chọn tạo báo cáo bằng AI. Nội dung được gửi có thể bao gồm thông tin về những người không sử dụng Tuturuuu.`,
    },
    {
      id: 'ai-providers',
      icon: 'globe',
      tone: 'blue',
      title: 'Bên xử lý yêu cầu AI',
      content: `Khi bạn dùng một tính năng AI, nội dung mà tính năng đó cần (như lời nhắc, tệp hoặc âm thanh cuộc họp bạn đưa vào, và nội dung liên quan trong không gian làm việc) được gửi tới nhà cung cấp AI như Google (Gemini), OpenAI, Anthropic hoặc nhà cung cấp khác trong [Danh mục bên xử lý phụ](/vi/legal/subprocessors). Các nhà cung cấp này hoạt động ngoài Việt Nam, chủ yếu tại Hoa Kỳ, nên đây là chuyển dữ liệu cá nhân ra nước ngoài.`,
    },
    {
      id: 'ai-limits',
      icon: 'scale',
      tone: 'amber',
      title: 'Độ chính xác và xem xét của con người',
      content: `Kết quả AI có thể sai, thiếu hoặc thiên lệch. Hãy kiểm tra trước khi sử dụng, và không dùng AI làm căn cứ duy nhất cho quyết định về học tập, việc làm, sức khỏe, tài chính hoặc quyền pháp lý của một người. Bạn có thể yêu cầu con người xem xét lại kết quả ảnh hưởng đến bạn qua privacy@tuturuuu.com.`,
    },
    {
      id: 'ai-minors',
      icon: 'users',
      tone: 'rose',
      title: 'Người chưa thành niên',
      content:
        'Tuturuuu hiện chưa kiểm tra độ tuổi trước khi tính năng AI hoạt động.',
    },
  ],
  summaryDescription:
    'Cách Tuturuuu sử dụng trí tuệ nhân tạo và lựa chọn của bạn.',
  summaryRows: [
    {
      topic: 'Lựa chọn',
      summary:
        'Trên ứng dụng di động và ứng dụng đã kết nối, các tính năng AI được hỗ trợ xin phép trước; trình duyệt web và tính năng tự động gắn nhãn thư thì không.',
    },
    {
      topic: 'Nhà cung cấp',
      summary: 'Gemini, OpenAI, Anthropic và bên khác, ở nước ngoài.',
    },
    {
      topic: 'Xem xét',
      summary: 'Kiểm tra kết quả AI; yêu cầu con người xem xét.',
    },
  ],
  summaryTitle: 'Tóm tắt về AI',
  title: 'Thông báo về',
};

export const AI_NOTICE_DOCUMENTS: Record<LegalLocale, LegalDocument> = {
  en,
  vi,
};

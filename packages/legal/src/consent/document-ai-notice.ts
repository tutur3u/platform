import type { LegalDocument, LegalLocale } from '../types';
import { CONSENT_DOCUMENTS_DATE } from './dates';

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
      content: `Mira and other Tuturuuu assistants are artificial intelligence systems, not people. Features that generate text, summaries, transcripts, images or audio with AI are identified as AI in the product. Where the law requires machine-readable marking of AI-generated images, audio or video, Tuturuuu applies it. This notice is given under Vietnam's Law on Artificial Intelligence No. 134/2025/QH15 and the EU AI Act where they apply.`,
    },
    {
      id: 'ai-choice',
      icon: 'shield',
      tone: 'purple',
      title: 'AI features are your choice',
      content: `AI features use your content only after you allow them, either at sign-up or the first time you use one. Without that permission, AI features stay off and every other feature works. You can withdraw at any time under **Settings › Privacy › Consents**; AI requests stop from that moment. Workspace administrators can also turn AI features off for their workspace.`,
    },
    {
      id: 'ai-providers',
      icon: 'globe',
      tone: 'blue',
      title: 'Who processes your AI requests',
      content: `When you use an AI feature, the content you choose (your prompt, the files or meeting audio you include, and the context the feature needs) is sent to an AI provider, such as Google (Gemini), OpenAI or Anthropic, or another provider listed in the [Subprocessor Registry](/legal/subprocessors). These providers operate outside Vietnam, mainly in the United States, so this is a cross-border transfer. Providers process the content only to return a response, under contracts and no-training settings where they are offered.`,
    },
    {
      id: 'ai-training',
      icon: 'database',
      tone: 'green',
      title: 'Training and improvement',
      content: `Tuturuuu does not give your content to AI providers to train their general-purpose models. Separately, and only if you are 18 or over and tick the optional "Improving AI" purpose, Tuturuuu may review your AI conversations and feedback to evaluate and improve its own AI features. You can withdraw that at any time.`,
    },
    {
      id: 'ai-limits',
      icon: 'scale',
      tone: 'amber',
      title: 'Accuracy and human review',
      content: `AI output can be wrong, incomplete or biased. Check it before you rely on it, and do not use it as the only basis for decisions about a person's education, employment, health, finances or legal rights. Tuturuuu does not use AI alone to make such decisions about you. You may ask for a person to review an outcome that affects you at privacy@tuturuuu.com.`,
    },
    {
      id: 'ai-minors',
      icon: 'users',
      tone: 'rose',
      title: 'Young people',
      content: `AI features follow the same age rules as the rest of Tuturuuu (see the [Children and Guardian Notice](/legal/children)). The optional "Improving AI" purpose is never offered to anyone under 18.`,
    },
  ],
  summaryDescription:
    'How Tuturuuu uses artificial intelligence and your choices.',
  summaryRows: [
    { topic: 'Choice', summary: 'AI is off until you allow it.' },
    {
      topic: 'Providers',
      summary: 'Gemini, OpenAI, Anthropic and others, abroad.',
    },
    { topic: 'Training', summary: 'No provider training on your content.' },
    { topic: 'Review', summary: 'Check AI output; ask for human review.' },
  ],
  summaryTitle: 'AI at a glance',
  title: 'AI Use',
  version: CONSENT_DOCUMENTS_DATE,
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
      content: `Mira và các trợ lý khác của Tuturuuu là hệ thống trí tuệ nhân tạo, không phải con người. Tính năng tạo văn bản, bản tóm tắt, bản ghi lời, hình ảnh hoặc âm thanh bằng AI được nhận diện là AI trong sản phẩm. Khi pháp luật yêu cầu gắn dấu hiệu máy đọc được cho hình ảnh, âm thanh hoặc video do AI tạo ra, Tuturuuu thực hiện việc gắn dấu hiệu đó. Thông báo này được đưa ra theo Luật Trí tuệ nhân tạo số 134/2025/QH15 của Việt Nam và Đạo luật AI của EU khi áp dụng.`,
    },
    {
      id: 'ai-choice',
      icon: 'shield',
      tone: 'purple',
      title: 'Bạn quyết định việc dùng AI',
      content: `Tính năng AI chỉ sử dụng nội dung của bạn sau khi bạn cho phép, khi đăng ký hoặc lần đầu sử dụng. Nếu chưa cho phép, tính năng AI tắt và mọi tính năng khác vẫn hoạt động. Bạn có thể rút lại bất cứ lúc nào tại **Cài đặt › Quyền riêng tư › Đồng ý**; yêu cầu AI dừng ngay từ thời điểm đó. Quản trị viên không gian làm việc cũng có thể tắt tính năng AI cho không gian của mình.`,
    },
    {
      id: 'ai-providers',
      icon: 'globe',
      tone: 'blue',
      title: 'Bên xử lý yêu cầu AI',
      content: `Khi bạn dùng một tính năng AI, nội dung bạn chọn (lời nhắc, tệp hoặc âm thanh cuộc họp bạn đưa vào, và ngữ cảnh tính năng cần) được gửi tới nhà cung cấp AI như Google (Gemini), OpenAI, Anthropic hoặc nhà cung cấp khác trong [Danh mục bên xử lý phụ](/vi/legal/subprocessors). Các nhà cung cấp này hoạt động ngoài Việt Nam, chủ yếu tại Hoa Kỳ, nên đây là chuyển dữ liệu cá nhân ra nước ngoài. Nhà cung cấp chỉ xử lý nội dung để trả kết quả, theo hợp đồng và thiết lập không huấn luyện khi được cung cấp.`,
    },
    {
      id: 'ai-training',
      icon: 'database',
      tone: 'green',
      title: 'Huấn luyện và cải thiện',
      content: `Tuturuuu không cung cấp nội dung của bạn cho nhà cung cấp AI để huấn luyện mô hình đa dụng của họ. Riêng biệt với điều đó, và chỉ khi bạn từ 18 tuổi và đánh dấu mục đích không bắt buộc "Cải thiện AI", Tuturuuu có thể xem xét cuộc trò chuyện AI và phản hồi của bạn để đánh giá và cải thiện tính năng AI của chính mình. Bạn có thể rút lại bất cứ lúc nào.`,
    },
    {
      id: 'ai-limits',
      icon: 'scale',
      tone: 'amber',
      title: 'Độ chính xác và xem xét của con người',
      content: `Kết quả AI có thể sai, thiếu hoặc thiên lệch. Hãy kiểm tra trước khi sử dụng, và không dùng AI làm căn cứ duy nhất cho quyết định về học tập, việc làm, sức khỏe, tài chính hoặc quyền pháp lý của một người. Tuturuuu không chỉ dùng AI để đưa ra các quyết định như vậy về bạn. Bạn có thể yêu cầu con người xem xét lại kết quả ảnh hưởng đến bạn qua privacy@tuturuuu.com.`,
    },
    {
      id: 'ai-minors',
      icon: 'users',
      tone: 'rose',
      title: 'Người chưa thành niên',
      content: `Tính năng AI tuân theo cùng quy định về độ tuổi như toàn bộ Tuturuuu (xem [Thông báo dành cho trẻ em và cha mẹ, người giám hộ](/vi/legal/children)). Mục đích không bắt buộc "Cải thiện AI" không bao giờ được đề xuất cho người dưới 18 tuổi.`,
    },
  ],
  summaryDescription:
    'Cách Tuturuuu sử dụng trí tuệ nhân tạo và lựa chọn của bạn.',
  summaryRows: [
    { topic: 'Lựa chọn', summary: 'AI tắt cho đến khi bạn cho phép.' },
    {
      topic: 'Nhà cung cấp',
      summary: 'Gemini, OpenAI, Anthropic và bên khác, ở nước ngoài.',
    },
    {
      topic: 'Huấn luyện',
      summary: 'Nhà cung cấp không huấn luyện trên nội dung của bạn.',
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

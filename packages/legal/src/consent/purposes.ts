import type { ConsentPurpose, ConsentPurposeId } from './types';

/** Age from which an optional purpose that shapes AI behaviour may be offered. */
export const AI_IMPROVEMENT_MINIMUM_AGE = 18;

/**
 * Purposes shown at the consent gate, in display order. Required purposes cover
 * only what the service cannot run without; everything else is optional,
 * starts unticked and never blocks sign-up (Law 91/2025/QH15 Art. 9,
 * Consumer Protection Law 2023 Art. 25).
 */
export const CONSENT_PURPOSES: readonly ConsentPurpose[] = [
  {
    id: 'terms_and_legal_obligations',
    required: true,
    documentKind: 'terms',
    label: {
      en: 'I agree to the Terms of Service and the Privacy Policy, and to processing that Tuturuuu must carry out to meet its legal obligations.',
      vi: 'Tôi đồng ý với Điều khoản dịch vụ, Chính sách quyền riêng tư và việc Tuturuuu xử lý dữ liệu để thực hiện nghĩa vụ theo quy định pháp luật.',
    },
    description: {
      en: 'Covers account security records, age checks, tax and accounting records, and responses to lawful requests from competent authorities.',
      vi: 'Bao gồm nhật ký bảo mật tài khoản, kiểm tra độ tuổi, hồ sơ thuế và kế toán, và phản hồi yêu cầu hợp pháp của cơ quan nhà nước có thẩm quyền.',
    },
  },
  {
    id: 'core_service',
    required: true,
    documentKind: 'personal-data-consent',
    label: {
      en: 'I consent to Tuturuuu processing my personal data to provide the core service, as set out in the Personal Data Processing Consent.',
      vi: 'Tôi đồng ý để Tuturuuu xử lý dữ liệu cá nhân của tôi nhằm cung cấp dịch vụ cốt lõi theo Văn bản đồng ý xử lý dữ liệu cá nhân.',
    },
    description: {
      en: 'Account, sign-in, workspaces, sync, notifications and support, including transfer to the listed infrastructure processors (hosting, network, email and, when you pay, payment providers), some of which operate outside Vietnam.',
      vi: 'Tài khoản, đăng nhập, không gian làm việc, đồng bộ, thông báo và hỗ trợ, bao gồm chuyển dữ liệu tới các bên xử lý hạ tầng được liệt kê (lưu trữ, mạng, email và nhà cung cấp thanh toán khi bạn thanh toán), trong đó có bên hoạt động ngoài Việt Nam.',
    },
  },
  {
    id: 'ai_processing',
    required: false,
    documentKind: 'ai-notice',
    label: {
      en: 'Allow AI features (Mira and other assistants) to send the content I choose to the listed AI providers.',
      vi: 'Cho phép các tính năng AI (Mira và trợ lý khác) gửi nội dung tôi chọn tới các nhà cung cấp AI được liệt kê.',
    },
    description: {
      en: 'Optional. AI providers such as Google Gemini, OpenAI and Anthropic process your request outside Vietnam. Without this, AI features stay off and everything else works.',
      vi: 'Không bắt buộc. Các nhà cung cấp AI như Google Gemini, OpenAI và Anthropic xử lý yêu cầu của bạn ngoài Việt Nam. Nếu không đồng ý, tính năng AI tắt và mọi tính năng khác vẫn hoạt động.',
    },
  },
  {
    id: 'product_email',
    required: false,
    documentKind: 'personal-data-consent',
    label: {
      en: 'Send me product news, tips and offers by email.',
      vi: 'Gửi cho tôi tin tức sản phẩm, mẹo sử dụng và ưu đãi qua email.',
    },
    description: {
      en: 'Optional. Account and security emails are sent regardless. You can unsubscribe at any time.',
      vi: 'Không bắt buộc. Email về tài khoản và bảo mật vẫn được gửi. Bạn có thể hủy đăng ký bất cứ lúc nào.',
    },
  },
  {
    id: 'product_analytics',
    required: false,
    documentKind: 'personal-data-consent',
    label: {
      en: 'Allow usage analytics beyond what is strictly necessary to run the service.',
      vi: 'Cho phép phân tích hành vi sử dụng ngoài mức tối thiểu cần thiết để vận hành dịch vụ.',
    },
    description: {
      en: 'Optional. Helps us understand which features are used. Reports only show groups of at least 10 people.',
      vi: 'Không bắt buộc. Giúp chúng tôi hiểu tính năng nào được sử dụng. Báo cáo chỉ hiển thị nhóm từ 10 người trở lên.',
    },
  },
  {
    id: 'ai_improvement',
    required: false,
    documentKind: 'ai-notice',
    minimumAge: AI_IMPROVEMENT_MINIMUM_AGE,
    label: {
      en: 'Allow Tuturuuu to use my AI conversations and feedback to evaluate and improve its AI features.',
      vi: 'Cho phép Tuturuuu sử dụng cuộc trò chuyện AI và phản hồi của tôi để đánh giá và cải thiện tính năng AI.',
    },
    description: {
      en: 'Optional, 18+ only. Never shared with AI providers for training their general-purpose models.',
      vi: 'Không bắt buộc, chỉ dành cho người từ 18 tuổi. Không bao giờ chia sẻ cho nhà cung cấp AI để huấn luyện mô hình đa dụng của họ.',
    },
  },
];

export const REQUIRED_CONSENT_PURPOSE_IDS: readonly ConsentPurposeId[] =
  CONSENT_PURPOSES.filter((purpose) => purpose.required).map(
    (purpose) => purpose.id
  );

export const CONSENT_PURPOSE_IDS: readonly ConsentPurposeId[] =
  CONSENT_PURPOSES.map((purpose) => purpose.id);

export function isConsentPurposeId(value: unknown): value is ConsentPurposeId {
  return (
    typeof value === 'string' &&
    (CONSENT_PURPOSE_IDS as readonly string[]).includes(value)
  );
}

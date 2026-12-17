import type { LegalDocument, LegalLocale, LegalSection } from '../types';
import { CONSENT_GATE_REVISION_DATE } from './dates';

export const CONSENT_REVISION_HISTORY_ENTRY = {
  effectiveDate: CONSENT_GATE_REVISION_DATE,
  publishedDate: CONSENT_GATE_REVISION_DATE,
  version: CONSENT_GATE_REVISION_DATE,
  kinds: ['privacy', 'terms'] as const,
  summary: {
    en: 'Added the minimum age (16 for self sign-up, guardian consent for 13–15, organisation-managed accounts under 13), per-purpose consent with optional purposes unticked, electronic acceptance and consent records, and the Vietnam legal bases and cross-border transfer disclosures under Law No. 91/2025/QH15 and Decree 356/2025/ND-CP. Published the Personal Data Processing Consent, AI Use Notice and Children and Guardian Notice.',
    vi: 'Bổ sung độ tuổi tối thiểu (16 tuổi khi tự đăng ký, cần sự đồng ý của người giám hộ với người từ 13 đến dưới 16 tuổi, chỉ tài khoản do tổ chức quản lý với người dưới 13 tuổi), đồng ý theo từng mục đích với các mục đích không bắt buộc không được đánh dấu sẵn, chấp nhận điện tử và bản ghi đồng ý, căn cứ pháp lý và việc chuyển dữ liệu ra nước ngoài theo Luật số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP. Công bố Văn bản đồng ý xử lý dữ liệu cá nhân, Thông báo về sử dụng AI và Thông báo dành cho trẻ em và cha mẹ, người giám hộ.',
  },
} as const;

const childrenSentence: Record<
  LegalLocale,
  readonly [oldText: string, newText: string]
> = {
  en: [
    'The Services are not directed to children below the minimum lawful age; administrators and guardians must obtain required consent, and AI features may have higher age restrictions.',
    'You must be 16 or over to create an account yourself. People aged 13 to 15 need the consent of a parent or guardian as well as their own, and people under 13 may only use accounts managed by a school or organisation that has obtained that consent. See the [Children and Guardian Notice](/legal/children).',
  ],
  vi: [
    'Dịch vụ không hướng tới trẻ dưới độ tuổi hợp pháp tối thiểu; quản trị viên và người giám hộ phải có đồng ý cần thiết, và tính năng AI có thể yêu cầu độ tuổi cao hơn.',
    'Bạn phải từ đủ 16 tuổi để tự tạo tài khoản. Người từ 13 đến dưới 16 tuổi cần sự đồng ý của cha mẹ hoặc người giám hộ cùng với sự đồng ý của chính mình; người dưới 13 tuổi chỉ được dùng tài khoản do nhà trường hoặc tổ chức quản lý khi tổ chức đó đã có sự đồng ý này. Xem [Thông báo dành cho trẻ em và cha mẹ, người giám hộ](/vi/legal/children).',
  ],
};

const privacyVietnamSection: Record<LegalLocale, LegalSection> = {
  en: {
    id: 'privacy-vietnam-consent',
    icon: 'scale',
    tone: 'rose',
    title: 'Vietnam: consent, legal bases and transfers',
    content: `For people in Vietnam and Vietnamese citizens, Tuturuuu processes personal data under the Law on Personal Data Protection No. 91/2025/QH15 and Decree 356/2025/ND-CP. Tuturuuu relies on your consent, given purpose by purpose in the [Personal Data Processing Consent](/legal/personal-data-consent), and on the other grounds the law allows, such as performing your agreement with Tuturuuu or meeting a legal obligation.

Optional purposes (AI features, product email, usage analytics and improving AI) start unticked and never limit the rest of the service. You can withdraw any consent under **Settings › Privacy › Consents**, and Tuturuuu keeps a record of each choice (document versions, purposes, time and app) without storing your date of birth or raw network identifiers in it.

Using processors outside Vietnam is a cross-border transfer of personal data. Tuturuuu prepares the transfer and processing impact assessments the law requires and notifies the competent authority of a breach within 72 hours where required. See the [AI Use Notice](/legal/ai-notice) for AI providers.`,
  },
  vi: {
    id: 'privacy-vietnam-consent',
    icon: 'scale',
    tone: 'rose',
    title: 'Việt Nam: sự đồng ý, căn cứ pháp lý và chuyển dữ liệu',
    content: `Với người ở Việt Nam và công dân Việt Nam, Tuturuuu xử lý dữ liệu cá nhân theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP. Tuturuuu dựa trên sự đồng ý của bạn, được đưa ra theo từng mục đích tại [Văn bản đồng ý xử lý dữ liệu cá nhân](/vi/legal/personal-data-consent), và các căn cứ khác pháp luật cho phép như thực hiện thỏa thuận giữa bạn và Tuturuuu hoặc thực hiện nghĩa vụ pháp lý.

Các mục đích không bắt buộc (tính năng AI, email sản phẩm, phân tích sử dụng và cải thiện AI) không được đánh dấu sẵn và không bao giờ hạn chế phần còn lại của dịch vụ. Bạn có thể rút lại bất kỳ sự đồng ý nào tại **Cài đặt › Quyền riêng tư › Đồng ý**, và Tuturuuu lưu bản ghi cho từng lựa chọn (phiên bản văn bản, mục đích, thời điểm và ứng dụng) mà không lưu ngày sinh hay mã định danh mạng gốc của bạn trong đó.

Việc sử dụng bên xử lý ngoài Việt Nam là chuyển dữ liệu cá nhân ra nước ngoài. Tuturuuu lập hồ sơ đánh giá tác động chuyển dữ liệu và xử lý dữ liệu theo quy định, và thông báo vi phạm cho cơ quan có thẩm quyền trong vòng 72 giờ khi pháp luật yêu cầu. Xem [Thông báo về sử dụng AI](/vi/legal/ai-notice) đối với nhà cung cấp AI.`,
  },
};

const termsEligibilitySection: Record<LegalLocale, LegalSection> = {
  en: {
    id: 'terms-eligibility',
    icon: 'users',
    tone: 'indigo',
    title: 'Eligibility, minimum age and electronic acceptance',
    content: `You must be 16 or over to create an account yourself. People aged 13 to 15 may use Tuturuuu only with the consent of a parent or guardian as well as their own, and people under 13 only through an account managed by a school or organisation that has obtained that consent. See the [Children and Guardian Notice](/legal/children).

You accept these Terms by ticking the required boxes and pressing **Agree and continue**. Under Vietnam's Law on Electronic Transactions No. 20/2023/QH15, that acceptance is a valid electronic agreement. Tuturuuu records the document versions you accepted and when, and you can download that record from **Settings › Privacy › Consents**. Before a material change applies to you, Tuturuuu will tell you and ask you to accept it again; if you do not, you may stop using the Services and export or delete your data.

These Terms are published in Vietnamese and English. If the two versions differ for a consumer in Vietnam, the interpretation more favourable to the consumer applies.`,
  },
  vi: {
    id: 'terms-eligibility',
    icon: 'users',
    tone: 'indigo',
    title: 'Điều kiện sử dụng, độ tuổi tối thiểu và chấp nhận điện tử',
    content: `Bạn phải từ đủ 16 tuổi để tự tạo tài khoản. Người từ 13 đến dưới 16 tuổi chỉ được sử dụng Tuturuuu khi có sự đồng ý của cha mẹ hoặc người giám hộ cùng với sự đồng ý của chính mình; người dưới 13 tuổi chỉ được dùng tài khoản do nhà trường hoặc tổ chức quản lý khi tổ chức đó đã có sự đồng ý này. Xem [Thông báo dành cho trẻ em và cha mẹ, người giám hộ](/vi/legal/children).

Bạn chấp nhận Điều khoản này bằng cách đánh dấu các ô bắt buộc và nhấn **Đồng ý và tiếp tục**. Theo Luật Giao dịch điện tử số 20/2023/QH15 của Việt Nam, việc chấp nhận này là thỏa thuận điện tử có giá trị pháp lý. Tuturuuu ghi nhận phiên bản văn bản bạn đã chấp nhận và thời điểm chấp nhận; bạn có thể tải bản ghi đó tại **Cài đặt › Quyền riêng tư › Đồng ý**. Trước khi một thay đổi quan trọng áp dụng cho bạn, Tuturuuu sẽ thông báo và đề nghị bạn chấp nhận lại; nếu bạn không chấp nhận, bạn có thể ngừng sử dụng Dịch vụ và xuất hoặc xóa dữ liệu của mình.

Điều khoản này được công bố bằng tiếng Việt và tiếng Anh. Nếu hai bản khác nhau đối với người tiêu dùng tại Việt Nam, cách hiểu có lợi hơn cho người tiêu dùng được áp dụng.`,
  },
};

function replaceExactOnce(
  content: string,
  [oldText, newText]: readonly [string, string]
): string {
  return content.includes(oldText)
    ? content.replace(oldText, newText)
    : content;
}

function withSection(
  sections: LegalSection[],
  section: LegalSection
): LegalSection[] {
  return sections.some((existing) => existing.id === section.id)
    ? sections
    : [...sections, section];
}

/** Applies the 2026-12-17 consent, age and Vietnam legal-basis revision. */
export function reviseConsentLegalDocument(
  document: LegalDocument
): LegalDocument {
  const locale = document.locale;
  if (document.kind === 'privacy') {
    const sections = document.sections.map((section) =>
      section.id === 'privacy-rights'
        ? {
            ...section,
            content: replaceExactOnce(
              section.content,
              childrenSentence[locale]
            ),
          }
        : section
    );
    return {
      ...document,
      sections: withSection(sections, privacyVietnamSection[locale]),
    };
  }
  if (document.kind === 'terms') {
    return {
      ...document,
      sections: withSection(document.sections, termsEligibilitySection[locale]),
    };
  }
  return document;
}

/** Dated canonical publication metadata for the Terms and Privacy Policy. */
export function proposeConsentLegalPublication(
  document: LegalDocument
): LegalDocument {
  if (document.kind !== 'privacy' && document.kind !== 'terms') return document;
  return {
    ...reviseConsentLegalDocument(document),
    effectiveDate: CONSENT_GATE_REVISION_DATE,
    publishedDate: CONSENT_GATE_REVISION_DATE,
    version: CONSENT_GATE_REVISION_DATE,
    reviewRequired: true,
  };
}

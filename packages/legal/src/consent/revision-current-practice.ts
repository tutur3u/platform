import type { LegalDocument, LegalLocale } from '../types';
import { CONSENT_DOCUMENTS_DATE, CONSENT_DOCUMENTS_VERSION } from './dates';

export const CURRENT_PRACTICE_REVISION_HISTORY_ENTRY = {
  effectiveDate: CONSENT_DOCUMENTS_DATE,
  publishedDate: CONSENT_DOCUMENTS_DATE,
  version: CONSENT_DOCUMENTS_VERSION,
  kinds: ['privacy', 'terms'] as const,
  summary: {
    en: 'Removed statements about transfer mechanisms, provider training settings and AI retention periods from the Privacy Policy, and corrected its Vietnam section and the acceptance section of the Terms to describe the controls available today: consent where we ask for it, AI data-sharing settings, requests by email, and acceptance by continuing past the sign-in page.',
    vi: 'Bỏ các nội dung về cơ chế chuyển dữ liệu, tùy chọn huấn luyện của nhà cung cấp và thời hạn lưu giữ dữ liệu AI trong Chính sách quyền riêng tư, đồng thời điều chỉnh mục về Việt Nam của chính sách này và mục chấp nhận trong Điều khoản dịch vụ để mô tả đúng các lựa chọn hiện có: sự đồng ý trong trường hợp chúng tôi xin sự đồng ý, cài đặt chia sẻ dữ liệu AI, yêu cầu qua email, và việc chấp nhận khi tiếp tục từ trang đăng nhập.',
  },
} as const;

/**
 * Section texts that describe the controls people have today. The per-purpose
 * consent screen, its records and the age check are not live, so these sections
 * do not mention them.
 */
const currentPracticeContent: Record<
  'privacy' | 'terms',
  { content: Record<LegalLocale, string>; sectionId: string }
> = {
  privacy: {
    sectionId: 'privacy-vietnam-consent',
    content: {
      en: `For people in Vietnam and Vietnamese citizens, Tuturuuu processes personal data under the Law on Personal Data Protection No. 91/2025/QH15 and Decree 356/2025/ND-CP. Tuturuuu relies on the grounds the law allows, such as performing your agreement with Tuturuuu, meeting a legal obligation, or your consent where we ask for it. See the [Personal Data Processing Consent](/legal/personal-data-consent) page for each purpose.

Product email is off by default. You can change AI data sharing for mobile and connected apps under **Settings › Mira** on the web or in the mobile app's settings. For any other choice, write to privacy@tuturuuu.com.

Using processors outside Vietnam is a cross-border transfer of personal data. Tuturuuu notifies the competent authority of a breach within 72 hours where required. See the [AI Use Notice](/legal/ai-notice) for AI providers.`,
      vi: `Với người ở Việt Nam và công dân Việt Nam, Tuturuuu xử lý dữ liệu cá nhân theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP. Tuturuuu dựa trên các căn cứ pháp luật cho phép, như thực hiện thỏa thuận giữa bạn và Tuturuuu, thực hiện nghĩa vụ pháp lý, hoặc sự đồng ý của bạn trong trường hợp chúng tôi xin sự đồng ý. Xem từng mục đích tại trang [Văn bản đồng ý xử lý dữ liệu cá nhân](/vi/legal/personal-data-consent).

Theo mặc định, email sản phẩm được tắt. Bạn có thể thay đổi việc chia sẻ dữ liệu AI trên ứng dụng di động và ứng dụng đã kết nối tại **Cài đặt › Mira** trên web hoặc trong phần cài đặt của ứng dụng di động. Với các lựa chọn khác, hãy gửi thư tới privacy@tuturuuu.com.

Việc sử dụng bên xử lý ngoài Việt Nam là chuyển dữ liệu cá nhân ra nước ngoài. Tuturuuu thông báo vi phạm cho cơ quan có thẩm quyền trong vòng 72 giờ khi pháp luật yêu cầu. Xem [Thông báo về sử dụng AI](/vi/legal/ai-notice) đối với nhà cung cấp AI.`,
    },
  },
  terms: {
    sectionId: 'terms-eligibility',
    content: {
      en: `You must be 16 or over to create an account yourself. People aged 13 to 15 may use Tuturuuu only with the consent of a parent or guardian as well as their own, and people under 13 only through an account managed by a school or organisation that has obtained that consent. See the [Children and Guardian Notice](/legal/children).

You accept these Terms when you continue past the sign-in page, which links to them. Under Vietnam's Law on Electronic Transactions No. 20/2023/QH15, that acceptance is a valid electronic agreement. If you do not accept a change to these Terms, you may stop using the Services and delete your account.

These Terms are published in Vietnamese and English. If the two versions differ for a consumer in Vietnam, the interpretation more favourable to the consumer applies.`,
      vi: `Bạn phải từ đủ 16 tuổi để tự tạo tài khoản. Người từ đủ 13 đến dưới 16 tuổi chỉ được sử dụng Tuturuuu khi có sự đồng ý của cha mẹ hoặc người giám hộ cùng với sự đồng ý của chính mình; người dưới 13 tuổi chỉ được dùng tài khoản do nhà trường hoặc tổ chức quản lý khi tổ chức đó đã có sự đồng ý này. Xem [Thông báo dành cho trẻ em và cha mẹ, người giám hộ](/vi/legal/children).

Bạn chấp nhận Điều khoản này khi bạn tiếp tục từ trang đăng nhập, nơi có liên kết tới Điều khoản này. Theo Luật Giao dịch điện tử số 20/2023/QH15 của Việt Nam, việc chấp nhận này là thỏa thuận điện tử có giá trị pháp lý. Nếu bạn không chấp nhận một thay đổi đối với Điều khoản này, bạn có thể ngừng sử dụng Dịch vụ và xóa tài khoản của mình.

Điều khoản này được công bố bằng tiếng Việt và tiếng Anh. Nếu hai bản khác nhau đối với người tiêu dùng tại Việt Nam, cách hiểu có lợi hơn cho người tiêu dùng được áp dụng.`,
    },
  },
};

/** Privacy Policy sentences outside that section, as exact replacements. */
const privacySentenceEdits: Record<
  LegalLocale,
  readonly (readonly [oldText: string, newText: string])[]
> = {
  en: [
    [
      'AI request metadata is retained for **365 days by default**. Prompt, output, tool-argument and tool-result capture is **off by default**; when a workspace explicitly enables it, captured AI content is retained for **30 days by default**. Workspace controls or enterprise terms may shorten or extend applicable periods. ',
      '',
    ],
    [
      ' Where required, Tuturuuu uses recognized transfer mechanisms and supplementary safeguards.',
      '',
    ],
    [
      'Tuturuuu does **not** use customer prompts, outputs, files or evaluation datasets for general-purpose model training by default. Applicable no-training or data-control settings are propagated to supported providers.',
      'Tuturuuu does **not** use customer prompts, outputs, files or evaluation datasets for general-purpose model training by default.',
    ],
  ],
  vi: [
    [
      '\n\nSiêu dữ liệu yêu cầu AI mặc định lưu **365 ngày**. Việc ghi lại lời nhắc, đầu ra, tham số và kết quả công cụ **mặc định tắt**; nếu được bật rõ ràng, nội dung AI mặc định lưu **30 ngày**. Cấu hình không gian làm việc hoặc thỏa thuận doanh nghiệp có thể điều chỉnh thời hạn.',
      '',
    ],
    [
      'Người từ 13 đến dưới 16 tuổi cần sự đồng ý',
      'Người từ đủ 13 đến dưới 16 tuổi cần sự đồng ý',
    ],
    [
      ' Khi cần, chúng tôi dùng cơ chế chuyển dữ liệu được công nhận và biện pháp bổ sung.',
      '',
    ],
    [
      'Tuturuuu **không** dùng lời nhắc, đầu ra, tệp hoặc bộ dữ liệu đánh giá của khách hàng để huấn luyện mô hình đa mục đích theo mặc định. Các tùy chọn không huấn luyện và kiểm soát dữ liệu được chuyển tới nhà cung cấp có hỗ trợ.',
      'Tuturuuu **không** dùng lời nhắc, đầu ra, tệp hoặc bộ dữ liệu đánh giá của khách hàng để huấn luyện mô hình đa mục đích theo mặc định.',
    ],
  ],
};

function applyPrivacySentenceEdits(document: LegalDocument): LegalDocument {
  let { sections } = document;
  for (const [oldText, newText] of privacySentenceEdits[document.locale]) {
    if (!sections.some((section) => section.content.includes(oldText)))
      throw new Error(`Missing privacy text: ${oldText}`);
    sections = sections.map((section) => ({
      ...section,
      content: section.content.replace(oldText, newText),
    }));
  }
  return {
    ...document,
    sections,
    // The AI section states Tuturuuu's own practice in full; a one-line row
    // would read as covering AI providers too.
    summaryRows: document.summaryRows.filter((row) => row.topic !== 'AI'),
  };
}

/** Dated canonical publication of the Terms and Privacy Policy that states current practice. */
export function proposeCurrentPracticeLegalPublication(
  document: LegalDocument
): LegalDocument {
  if (document.kind !== 'privacy' && document.kind !== 'terms') return document;
  const { content, sectionId } = currentPracticeContent[document.kind];
  if (!document.sections.some((section) => section.id === sectionId))
    throw new Error(`Missing legal section ${sectionId}`);
  const edited =
    document.kind === 'privacy'
      ? applyPrivacySentenceEdits(document)
      : document;
  return {
    ...edited,
    sections: edited.sections.map((section) =>
      section.id === sectionId
        ? { ...section, content: content[document.locale] }
        : section
    ),
    effectiveDate: CONSENT_DOCUMENTS_DATE,
    publishedDate: CONSENT_DOCUMENTS_DATE,
    version: CONSENT_DOCUMENTS_VERSION,
    reviewRequired: true,
  };
}

import type { LegalDocument, LegalLocale } from '../types';
import { CONSENT_DOCUMENTS_DATE } from './dates';

const en: LegalDocument = {
  badge: 'Consent',
  effectiveDate: CONSENT_DOCUMENTS_DATE,
  footer:
    'Requests about this consent may be sent to privacy@tuturuuu.com. This document requires legal review by Vietnamese counsel before final publication.',
  highlightedWord: 'Consent',
  kind: 'personal-data-consent',
  locale: 'en',
  publishedDate: CONSENT_DOCUMENTS_DATE,
  reviewRequired: true,
  sections: [
    {
      id: 'pdc-controller',
      icon: 'shield',
      tone: 'purple',
      title: 'Who processes your data',
      content: `**Tuturuuu JSC** ("Tuturuuu") is the personal data controller for your account. This document is the written consent described in Vietnam's Law on Personal Data Protection No. 91/2025/QH15 and Decree 356/2025/ND-CP. It applies together with the [Privacy Policy](/privacy) and the [Terms of Service](/terms).

You give consent by ticking each purpose separately and pressing **Agree and continue**. Unticked purposes are refused. Silence, inactivity or a pre-ticked box is never treated as consent.`,
    },
    {
      id: 'pdc-data',
      icon: 'database',
      tone: 'blue',
      title: 'Personal data we process',
      content: `- **Basic personal data:** name, display name, email address, profile picture, account and workspace identifiers, language and time zone.
- **Age band:** you enter your date of birth once; we keep only the resulting age band (for example "18 or over") and when it was checked, never the date itself.
- **Technical and security data:** sign-in records, IP address, device and browser information, and security events.
- **Content you create or upload:** tasks, documents, messages, files, calendar entries, meeting content and AI requests, processed to provide the features you use.
- **Payment data,** only when you buy something. Card details are handled by the payment provider, not stored by Tuturuuu.

Tuturuuu does not ask for sensitive personal data at sign-up. If you choose to put sensitive data (for example health information) into your content, it is processed only to provide the feature you use.`,
    },
    {
      id: 'pdc-purposes',
      icon: 'file',
      tone: 'green',
      title: 'Purposes and whether each is required',
      content: `1. **Terms and legal obligations (required).** Account security records, age checks, tax and accounting records, and responses to lawful requests from competent authorities.
2. **Core service (required).** Creating and securing your account, workspaces and sync, notifications, customer support, fraud and abuse prevention, and transfer to the listed infrastructure processors.
3. **AI features (optional).** Sending the content you choose to AI providers so Mira and other assistants can answer. See the [AI Use Notice](/legal/ai-notice).
4. **Product email (optional).** Product news, tips and offers.
5. **Usage analytics (optional).** Analytics beyond what is strictly necessary to run the service.
6. **Improving AI (optional, 18+ only).** Using your AI conversations and feedback to evaluate and improve Tuturuuu's AI features.

Only purposes 1 and 2 are needed to open an account. Refusing any optional purpose never limits the rest of the service.`,
    },
    {
      id: 'pdc-processors',
      icon: 'globe',
      tone: 'cyan',
      title: 'Processors and transfers outside Vietnam',
      content: `Tuturuuu uses processors to host and deliver the service, including Supabase (database and sign-in), Cloudflare (network and application hosting), email delivery providers and, when you pay, payment providers. AI providers receive data only if you allow AI features. The current list, with purposes, data categories and regions, is the [Subprocessor Registry](/legal/subprocessors).

Some processors operate outside Vietnam, including in the United States; the registry lists each provider's regions. Using them is a cross-border transfer of personal data. Tuturuuu prepares the transfer impact assessment required by Vietnamese law, binds processors by contract to process only on its instructions, and requires encryption in transit and at rest.`,
    },
    {
      id: 'pdc-retention',
      icon: 'clock',
      tone: 'amber',
      title: 'How long we keep data',
      content: `Account data is kept while your account is active. Content follows your workspace settings. Security logs are kept for the period the law requires and no longer than needed. Billing records are kept for statutory accounting periods. After you delete your account, data is deleted or anonymised, except where the law requires us to keep it.

Your consent record (document versions, purposes accepted and refused, time and app) is kept while your account exists, so that you and Tuturuuu can prove what you agreed to.`,
    },
    {
      id: 'pdc-rights',
      icon: 'scale',
      tone: 'indigo',
      title: 'Your rights and how to withdraw',
      content: `You have the right to be informed, to give or refuse consent, to withdraw consent, to access, correct and receive a copy of your data, to request deletion, to restrict or object to processing, to complain and to seek compensation, as provided by Vietnamese law and any other law that applies to you.

You can review and change optional purposes at any time under **Settings › Privacy › Consents**, and download a copy of your consent record there. Withdrawal is as easy as giving consent and takes effect for future processing; it does not affect processing already carried out lawfully.

Withdrawing a required purpose means Tuturuuu can no longer provide the service: your account is restricted to reading your consent record, exporting data and deleting the account. We acknowledge requests sent to privacy@tuturuuu.com within 2 working days and answer within the time the law sets.`,
    },
    {
      id: 'pdc-risks',
      icon: 'lock',
      tone: 'rose',
      title: 'Possible risks',
      content: `No system is perfectly secure. Possible unwanted consequences include unauthorised access after a security incident, or an AI answer that is inaccurate. Tuturuuu limits these risks with access controls, encryption, monitoring and incident response, and will notify the competent authority within 72 hours of detecting a breach where the law requires it.`,
    },
  ],
  summaryDescription:
    'What you agree to when you create a Tuturuuu account, purpose by purpose.',
  summaryRows: [
    {
      topic: 'Required',
      summary: 'Terms, legal obligations and core service.',
    },
    {
      topic: 'Optional',
      summary: 'AI, product email, analytics, improving AI.',
    },
    {
      topic: 'Age',
      summary: 'Only an age band is stored, never your birth date.',
    },
    {
      topic: 'Withdraw',
      summary: 'Settings › Privacy › Consents, at any time.',
    },
  ],
  summaryTitle: 'Consent at a glance',
  title: 'Personal Data Processing',
  version: CONSENT_DOCUMENTS_DATE,
};

const vi: LegalDocument = {
  ...en,
  badge: 'Đồng ý',
  footer:
    'Gửi yêu cầu liên quan đến văn bản đồng ý này tới privacy@tuturuuu.com. Văn bản cần được rà soát pháp lý bởi luật sư Việt Nam trước khi công bố chính thức.',
  highlightedWord: 'dữ liệu cá nhân',
  locale: 'vi',
  sections: [
    {
      id: 'pdc-controller',
      icon: 'shield',
      tone: 'purple',
      title: 'Bên xử lý dữ liệu của bạn',
      content: `**Công ty Cổ phần Tuturuuu** ("Tuturuuu") là bên kiểm soát dữ liệu cá nhân đối với tài khoản của bạn. Văn bản này là văn bản đồng ý theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP, được áp dụng cùng [Chính sách quyền riêng tư](/vi/privacy) và [Điều khoản dịch vụ](/vi/terms).

Bạn đồng ý bằng cách đánh dấu riêng từng mục đích và nhấn **Đồng ý và tiếp tục**. Mục đích không được đánh dấu là không đồng ý. Sự im lặng, không phản hồi hoặc ô được đánh dấu sẵn không bao giờ được coi là đồng ý.`,
    },
    {
      id: 'pdc-data',
      icon: 'database',
      tone: 'blue',
      title: 'Dữ liệu cá nhân được xử lý',
      content: `- **Dữ liệu cá nhân cơ bản:** họ tên, tên hiển thị, địa chỉ email, ảnh đại diện, mã định danh tài khoản và không gian làm việc, ngôn ngữ và múi giờ.
- **Nhóm tuổi:** bạn nhập ngày sinh một lần; chúng tôi chỉ lưu nhóm tuổi tương ứng (ví dụ "từ 18 tuổi") và thời điểm kiểm tra, không lưu ngày sinh.
- **Dữ liệu kỹ thuật và bảo mật:** lịch sử đăng nhập, địa chỉ IP, thông tin thiết bị và trình duyệt, sự kiện bảo mật.
- **Nội dung bạn tạo hoặc tải lên:** công việc, tài liệu, tin nhắn, tệp, lịch, nội dung cuộc họp và yêu cầu AI, được xử lý để cung cấp tính năng bạn sử dụng.
- **Dữ liệu thanh toán,** chỉ khi bạn mua hàng. Thông tin thẻ do nhà cung cấp thanh toán xử lý, Tuturuuu không lưu trữ.

Tuturuuu không yêu cầu dữ liệu cá nhân nhạy cảm khi đăng ký. Nếu bạn tự đưa dữ liệu nhạy cảm (ví dụ thông tin sức khỏe) vào nội dung của mình, dữ liệu đó chỉ được xử lý để cung cấp tính năng bạn sử dụng.`,
    },
    {
      id: 'pdc-purposes',
      icon: 'file',
      tone: 'green',
      title: 'Mục đích xử lý và tính bắt buộc',
      content: `1. **Điều khoản và nghĩa vụ pháp lý (bắt buộc).** Nhật ký bảo mật tài khoản, kiểm tra độ tuổi, hồ sơ thuế và kế toán, phản hồi yêu cầu hợp pháp của cơ quan nhà nước có thẩm quyền.
2. **Dịch vụ cốt lõi (bắt buộc).** Tạo và bảo vệ tài khoản, không gian làm việc và đồng bộ, thông báo, hỗ trợ khách hàng, phòng chống gian lận và lạm dụng, và chuyển dữ liệu tới các bên xử lý hạ tầng được liệt kê.
3. **Tính năng AI (không bắt buộc).** Gửi nội dung bạn chọn tới nhà cung cấp AI để Mira và các trợ lý khác trả lời. Xem [Thông báo về sử dụng AI](/vi/legal/ai-notice).
4. **Email sản phẩm (không bắt buộc).** Tin tức sản phẩm, mẹo sử dụng và ưu đãi.
5. **Phân tích sử dụng (không bắt buộc).** Phân tích ngoài mức tối thiểu cần thiết để vận hành dịch vụ.
6. **Cải thiện AI (không bắt buộc, chỉ từ 18 tuổi).** Sử dụng cuộc trò chuyện AI và phản hồi của bạn để đánh giá và cải thiện tính năng AI của Tuturuuu.

Chỉ mục đích 1 và 2 là cần thiết để mở tài khoản. Từ chối bất kỳ mục đích không bắt buộc nào không làm hạn chế phần còn lại của dịch vụ.`,
    },
    {
      id: 'pdc-processors',
      icon: 'globe',
      tone: 'cyan',
      title: 'Bên xử lý và chuyển dữ liệu ra nước ngoài',
      content: `Tuturuuu sử dụng các bên xử lý để lưu trữ và cung cấp dịch vụ, gồm Supabase (cơ sở dữ liệu và đăng nhập), Cloudflare (mạng và lưu trữ ứng dụng), nhà cung cấp gửi email và, khi bạn thanh toán, nhà cung cấp thanh toán. Nhà cung cấp AI chỉ nhận dữ liệu nếu bạn cho phép tính năng AI. Danh sách hiện hành, kèm mục đích, loại dữ liệu và khu vực, có tại [Danh mục bên xử lý phụ](/vi/legal/subprocessors).

Một số bên xử lý hoạt động ngoài Việt Nam, bao gồm tại Hoa Kỳ; danh mục nêu rõ khu vực của từng nhà cung cấp. Việc sử dụng các bên này là chuyển dữ liệu cá nhân ra nước ngoài. Tuturuuu lập hồ sơ đánh giá tác động chuyển dữ liệu cá nhân ra nước ngoài theo quy định pháp luật Việt Nam, ràng buộc bên xử lý bằng hợp đồng chỉ xử lý theo chỉ dẫn của Tuturuuu, và yêu cầu mã hóa khi truyền và khi lưu trữ.`,
    },
    {
      id: 'pdc-retention',
      icon: 'clock',
      tone: 'amber',
      title: 'Thời gian lưu trữ',
      content: `Dữ liệu tài khoản được lưu trong thời gian tài khoản còn hoạt động. Nội dung được lưu theo thiết lập của không gian làm việc. Nhật ký bảo mật được lưu theo thời hạn pháp luật yêu cầu và không lâu hơn mức cần thiết. Hồ sơ thanh toán được lưu theo thời hạn kế toán luật định. Sau khi bạn xóa tài khoản, dữ liệu được xóa hoặc ẩn danh hóa, trừ trường hợp pháp luật yêu cầu lưu giữ.

Bản ghi đồng ý của bạn (phiên bản văn bản, mục đích đồng ý và không đồng ý, thời điểm và ứng dụng) được lưu trong thời gian tài khoản tồn tại, để bạn và Tuturuuu chứng minh được nội dung đã đồng ý.`,
    },
    {
      id: 'pdc-rights',
      icon: 'scale',
      tone: 'indigo',
      title: 'Quyền của bạn và cách rút lại đồng ý',
      content: `Bạn có quyền được biết, đồng ý hoặc không đồng ý, rút lại sự đồng ý, xem, chỉnh sửa và nhận bản sao dữ liệu, yêu cầu xóa, hạn chế hoặc phản đối xử lý, khiếu nại và yêu cầu bồi thường theo quy định pháp luật Việt Nam và pháp luật khác áp dụng cho bạn.

Bạn có thể xem và thay đổi các mục đích không bắt buộc bất cứ lúc nào tại **Cài đặt › Quyền riêng tư › Đồng ý**, và tải về bản sao bản ghi đồng ý tại đó. Việc rút lại đồng ý dễ dàng như khi đồng ý và có hiệu lực cho việc xử lý trong tương lai; không ảnh hưởng đến việc xử lý hợp pháp đã thực hiện trước đó.

Rút lại một mục đích bắt buộc nghĩa là Tuturuuu không thể tiếp tục cung cấp dịch vụ: tài khoản của bạn chỉ còn xem bản ghi đồng ý, xuất dữ liệu và xóa tài khoản. Chúng tôi xác nhận yêu cầu gửi tới privacy@tuturuuu.com trong 2 ngày làm việc và trả lời trong thời hạn pháp luật quy định.`,
    },
    {
      id: 'pdc-risks',
      icon: 'lock',
      tone: 'rose',
      title: 'Rủi ro có thể xảy ra',
      content: `Không có hệ thống nào an toàn tuyệt đối. Hậu quả không mong muốn có thể xảy ra gồm truy cập trái phép sau một sự cố bảo mật, hoặc câu trả lời AI không chính xác. Tuturuuu hạn chế các rủi ro này bằng kiểm soát truy cập, mã hóa, giám sát và ứng phó sự cố, và thông báo cho cơ quan có thẩm quyền trong vòng 72 giờ kể từ khi phát hiện vi phạm khi pháp luật yêu cầu.`,
    },
  ],
  summaryDescription:
    'Nội dung bạn đồng ý khi tạo tài khoản Tuturuuu, theo từng mục đích.',
  summaryRows: [
    {
      topic: 'Bắt buộc',
      summary: 'Điều khoản, nghĩa vụ pháp lý và dịch vụ cốt lõi.',
    },
    {
      topic: 'Không bắt buộc',
      summary: 'AI, email sản phẩm, phân tích, cải thiện AI.',
    },
    { topic: 'Độ tuổi', summary: 'Chỉ lưu nhóm tuổi, không lưu ngày sinh.' },
    {
      topic: 'Rút lại',
      summary: 'Cài đặt › Quyền riêng tư › Đồng ý, bất cứ lúc nào.',
    },
  ],
  summaryTitle: 'Tóm tắt văn bản đồng ý',
  title: 'Văn bản đồng ý xử lý',
};

export const PERSONAL_DATA_CONSENT_DOCUMENTS: Record<
  LegalLocale,
  LegalDocument
> = { en, vi };

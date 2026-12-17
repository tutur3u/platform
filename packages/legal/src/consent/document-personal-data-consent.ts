import type { LegalDocument, LegalLocale } from '../types';
import { CONSENT_DOCUMENTS_DATE, CONSENT_DOCUMENTS_VERSION } from './dates';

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
      content: `**Tuturuuu JSC** ("Tuturuuu") is the personal data controller for your account. This document explains how Tuturuuu processes account data, with reference to Vietnam's Law on Personal Data Protection No. 91/2025/QH15 and Decree 356/2025/ND-CP. It applies together with the [Privacy Policy](/privacy) and the [Terms of Service](/terms).

Tuturuuu does not yet ask for this consent purpose by purpose. Reading this page or signing in does not record your consent to the optional purposes below.`,
    },
    {
      id: 'pdc-data',
      icon: 'database',
      tone: 'blue',
      title: 'Personal data we process',
      content: `- **Basic personal data:** name, display name, email address, profile picture, account and workspace identifiers, language and time zone.
- **Date of birth:** we do not ask for it when you sign up. If a birthday is added to a profile, that date is stored.
- **Technical and security data:** sign-in records, IP address, device and browser information, and security events.
- **Content you create or upload:** tasks, documents, messages, files, calendar entries, meeting content and AI requests, processed to provide the features you use.
- **Payment data,** when you buy something, and bank transfer records, when a workspace connects SePay. Card details are handled by the payment provider, not stored by Tuturuuu.

Tuturuuu does not ask for sensitive personal data at sign-up. If you choose to put sensitive data (for example health information) into your content, it is processed only to provide the feature you use.`,
    },
    {
      id: 'pdc-purposes',
      icon: 'file',
      tone: 'green',
      title: 'Purposes and whether each is required',
      content: `1. **Terms and legal obligations (required).** Account security records, tax and accounting records, and responses to lawful requests from competent authorities.
2. **Core service (required).** Creating and securing your account, workspaces and sync, notifications, customer support, fraud and abuse prevention, and transfer to the listed infrastructure processors.
3. **AI features (optional).** Sending content to AI providers so that Mira and other AI features can work. In a web browser, this happens without a separate permission. Sorting of bank transfers has no switch of its own: it runs while a workspace is connected to SePay. See the [AI Use Notice](/legal/ai-notice).
4. **Product email (optional).** Product news, tips and offers.
5. **Usage analytics (optional).** Analytics beyond what is strictly necessary to run the service.

To open an account you agree to the Terms of Service and the Privacy Policy. You do not have to accept product email or usage analytics.`,
    },
    {
      id: 'pdc-processors',
      icon: 'globe',
      tone: 'cyan',
      title: 'Processors and transfers outside Vietnam',
      content: `Tuturuuu uses processors to host and deliver the service, including Supabase (database and sign-in), Cloudflare (network and application hosting), email delivery providers and, when you pay, payment providers. AI providers receive content when an AI feature processes it. On mobile and in connected apps, supported AI features ask for your permission first. The current list is the [Subprocessor Registry](/legal/subprocessors).

Some processors operate outside Vietnam, including in the United States. The registry gives only general region information. Using them is a cross-border transfer of personal data. Tuturuuu uses encryption in transit.`,
    },
    {
      id: 'pdc-retention',
      icon: 'clock',
      tone: 'amber',
      title: 'How long we keep data',
      content: `Account data is kept while your account is active. Security logs are kept for security and legal purposes; automatic deletion is not yet in place for all of them. Billing records are kept for statutory accounting periods. When you delete your account, your account is removed. Some related data, such as content in shared workspaces, copies held by providers and backups, may remain. Write to privacy@tuturuuu.com to ask about it.

When a signed-in user makes a choice about AI data sharing, Tuturuuu records that choice with the account.`,
    },
    {
      id: 'pdc-rights',
      icon: 'scale',
      tone: 'indigo',
      title: 'Your rights and how to withdraw',
      content: `You have the right to be informed, to give or refuse consent, to withdraw consent, to access, correct and receive a copy of your data, to request deletion, to restrict or object to processing, to complain and to seek compensation, as provided by Vietnamese law and any other law that applies to you.

You can change AI data sharing for mobile and connected apps under **Settings › Mira** on the web or in the mobile app's settings. For any other choice, or for a copy of your data, write to privacy@tuturuuu.com. Withdrawal applies to future processing; it does not affect processing already carried out lawfully.

If you no longer agree to the Terms of Service or the Privacy Policy, you can stop using Tuturuuu and delete your account. We acknowledge requests sent to privacy@tuturuuu.com within 2 working days and answer within the time the law sets.`,
    },
    {
      id: 'pdc-risks',
      icon: 'lock',
      tone: 'rose',
      title: 'Possible risks',
      content: `No system is perfectly secure. Possible unwanted consequences include unauthorised access after a security incident, or an AI answer that is inaccurate. Tuturuuu limits these risks with access controls, encryption in transit, monitoring and incident response, and will notify the competent authority within 72 hours of detecting a breach where the law requires it.`,
    },
  ],
  summaryDescription:
    'How Tuturuuu processes account data, purpose by purpose.',
  summaryRows: [
    {
      topic: 'Required',
      summary: 'Terms, legal obligations and core service.',
    },
    {
      topic: 'Optional',
      summary: 'AI, product email, analytics.',
    },
    {
      topic: 'Age',
      summary: 'Not asked at sign-up today.',
    },
    {
      topic: 'Withdraw',
      summary: 'In settings or by email.',
    },
  ],
  summaryTitle: 'Consent at a glance',
  title: 'Personal Data Processing',
  version: CONSENT_DOCUMENTS_VERSION,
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
      title: 'Ai xử lý dữ liệu của bạn',
      content: `**Công ty Cổ phần Tuturuuu** ("Tuturuuu") là bên kiểm soát dữ liệu cá nhân đối với tài khoản của bạn. Văn bản này giải thích cách Tuturuuu xử lý dữ liệu tài khoản, có viện dẫn Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP, được áp dụng cùng [Chính sách quyền riêng tư](/vi/privacy) và [Điều khoản dịch vụ](/vi/terms).

Tuturuuu hiện chưa xin sự đồng ý của bạn theo từng mục đích. Việc đọc trang này hoặc đăng nhập không được ghi nhận là đồng ý với các mục đích không bắt buộc dưới đây.`,
    },
    {
      id: 'pdc-data',
      icon: 'database',
      tone: 'blue',
      title: 'Dữ liệu cá nhân được xử lý',
      content: `- **Dữ liệu cá nhân cơ bản:** họ tên, tên hiển thị, địa chỉ email, ảnh đại diện, mã định danh tài khoản và không gian làm việc, ngôn ngữ và múi giờ.
- **Ngày sinh:** chúng tôi không hỏi ngày sinh khi bạn đăng ký. Nếu ngày sinh được thêm vào hồ sơ, ngày đó sẽ được lưu.
- **Dữ liệu kỹ thuật và bảo mật:** lịch sử đăng nhập, địa chỉ IP, thông tin thiết bị và trình duyệt, sự kiện bảo mật.
- **Nội dung bạn tạo hoặc tải lên:** công việc, tài liệu, tin nhắn, tệp, lịch, nội dung cuộc họp và yêu cầu AI, được xử lý để cung cấp tính năng bạn sử dụng.
- **Dữ liệu thanh toán,** khi bạn mua hàng, và thông tin giao dịch chuyển khoản, khi không gian làm việc kết nối SePay. Thông tin thẻ do nhà cung cấp thanh toán xử lý, Tuturuuu không lưu trữ.

Tuturuuu không yêu cầu dữ liệu cá nhân nhạy cảm khi đăng ký. Nếu bạn tự đưa dữ liệu nhạy cảm (ví dụ thông tin sức khỏe) vào nội dung của mình, dữ liệu đó chỉ được xử lý để cung cấp tính năng bạn sử dụng.`,
    },
    {
      id: 'pdc-purposes',
      icon: 'file',
      tone: 'green',
      title: 'Mục đích xử lý và tính bắt buộc',
      content: `1. **Điều khoản và nghĩa vụ pháp lý (bắt buộc).** Nhật ký bảo mật tài khoản, hồ sơ thuế và kế toán, phản hồi yêu cầu hợp pháp của cơ quan nhà nước có thẩm quyền.
2. **Dịch vụ cốt lõi (bắt buộc).** Tạo và bảo vệ tài khoản, không gian làm việc và đồng bộ, thông báo, hỗ trợ khách hàng, phòng chống gian lận và lạm dụng, và chuyển dữ liệu tới các bên xử lý hạ tầng được liệt kê.
3. **Tính năng AI (không bắt buộc).** Gửi nội dung tới nhà cung cấp AI để Mira và các tính năng AI khác hoạt động. Trên trình duyệt web, việc này diễn ra mà không có bước xin phép riêng. Việc phân loại giao dịch chuyển khoản không có nút bật tắt riêng: tính năng này chạy khi không gian làm việc đang kết nối SePay. Xem [Thông báo về sử dụng AI](/vi/legal/ai-notice).
4. **Email sản phẩm (không bắt buộc).** Tin tức sản phẩm, mẹo sử dụng và ưu đãi.
5. **Phân tích sử dụng (không bắt buộc).** Phân tích ngoài mức tối thiểu cần thiết để vận hành dịch vụ.

Để mở tài khoản, bạn cần đồng ý với Điều khoản dịch vụ và Chính sách quyền riêng tư. Bạn không bắt buộc phải chấp nhận email sản phẩm hoặc phân tích sử dụng.`,
    },
    {
      id: 'pdc-processors',
      icon: 'globe',
      tone: 'cyan',
      title: 'Bên xử lý và chuyển dữ liệu ra nước ngoài',
      content: `Tuturuuu sử dụng các bên xử lý để lưu trữ và cung cấp dịch vụ, gồm Supabase (cơ sở dữ liệu và đăng nhập), Cloudflare (mạng và lưu trữ ứng dụng), nhà cung cấp gửi email và, khi bạn thanh toán, nhà cung cấp thanh toán. Nhà cung cấp AI nhận nội dung khi một tính năng AI xử lý nội dung đó. Trên ứng dụng di động và ứng dụng đã kết nối, các tính năng AI được hỗ trợ sẽ xin phép bạn trước. Danh sách hiện hành có tại [Danh mục bên xử lý phụ](/vi/legal/subprocessors).

Một số bên xử lý hoạt động ngoài Việt Nam, bao gồm tại Hoa Kỳ. Danh mục chỉ nêu khái quát thông tin về khu vực. Việc sử dụng các bên này là chuyển dữ liệu cá nhân ra nước ngoài. Tuturuuu sử dụng mã hóa khi truyền dữ liệu.`,
    },
    {
      id: 'pdc-retention',
      icon: 'clock',
      tone: 'amber',
      title: 'Thời gian lưu trữ',
      content: `Dữ liệu tài khoản được lưu trong thời gian tài khoản còn hoạt động. Nhật ký bảo mật được lưu cho mục đích bảo mật và pháp lý; hiện chưa phải mọi nhật ký đều được tự động xóa. Hồ sơ thanh toán được lưu theo thời hạn kế toán luật định. Khi bạn xóa tài khoản, tài khoản của bạn được gỡ bỏ. Một số dữ liệu liên quan, như nội dung trong không gian làm việc dùng chung, bản sao tại nhà cung cấp và bản sao lưu, có thể vẫn còn. Hãy gửi thư tới privacy@tuturuuu.com để hỏi thêm về việc này.

Khi bạn đã đăng nhập và đưa ra lựa chọn về chia sẻ dữ liệu AI, Tuturuuu ghi nhận lựa chọn đó gắn với tài khoản của bạn.`,
    },
    {
      id: 'pdc-rights',
      icon: 'scale',
      tone: 'indigo',
      title: 'Quyền của bạn và cách rút lại đồng ý',
      content: `Bạn có quyền được biết, đồng ý hoặc không đồng ý, rút lại sự đồng ý, xem, chỉnh sửa và nhận bản sao dữ liệu, yêu cầu xóa, hạn chế hoặc phản đối xử lý, khiếu nại và yêu cầu bồi thường theo quy định pháp luật Việt Nam và pháp luật khác áp dụng cho bạn.

Bạn có thể thay đổi việc chia sẻ dữ liệu AI trên ứng dụng di động và ứng dụng đã kết nối tại **Cài đặt › Mira** trên web hoặc trong phần cài đặt của ứng dụng di động. Với các lựa chọn khác, hoặc để nhận bản sao dữ liệu của bạn, hãy gửi thư tới privacy@tuturuuu.com. Việc rút lại sự đồng ý có hiệu lực đối với việc xử lý trong tương lai và không ảnh hưởng đến việc xử lý hợp pháp đã thực hiện trước đó.

Nếu không còn đồng ý với Điều khoản dịch vụ hoặc Chính sách quyền riêng tư, bạn có thể ngừng sử dụng Tuturuuu và xóa tài khoản. Chúng tôi xác nhận yêu cầu gửi tới privacy@tuturuuu.com trong 2 ngày làm việc và trả lời trong thời hạn pháp luật quy định.`,
    },
    {
      id: 'pdc-risks',
      icon: 'lock',
      tone: 'rose',
      title: 'Rủi ro có thể xảy ra',
      content: `Không có hệ thống nào an toàn tuyệt đối. Hậu quả không mong muốn có thể xảy ra gồm truy cập trái phép sau một sự cố bảo mật, hoặc câu trả lời AI không chính xác. Tuturuuu hạn chế các rủi ro này bằng kiểm soát truy cập, mã hóa khi truyền dữ liệu, giám sát và ứng phó sự cố, và thông báo cho cơ quan có thẩm quyền trong vòng 72 giờ kể từ khi phát hiện vi phạm khi pháp luật yêu cầu.`,
    },
  ],
  summaryDescription:
    'Cách Tuturuuu xử lý dữ liệu tài khoản, theo từng mục đích.',
  summaryRows: [
    {
      topic: 'Bắt buộc',
      summary: 'Điều khoản, nghĩa vụ pháp lý và dịch vụ cốt lõi.',
    },
    {
      topic: 'Không bắt buộc',
      summary: 'AI, email sản phẩm, phân tích.',
    },
    { topic: 'Độ tuổi', summary: 'Hiện chưa hỏi khi đăng ký.' },
    {
      topic: 'Rút lại',
      summary: 'Trong phần cài đặt hoặc qua email.',
    },
  ],
  summaryTitle: 'Tóm tắt văn bản đồng ý',
  title: 'Văn bản đồng ý xử lý',
};

export const PERSONAL_DATA_CONSENT_DOCUMENTS: Record<
  LegalLocale,
  LegalDocument
> = { en, vi };

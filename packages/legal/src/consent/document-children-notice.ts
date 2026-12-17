import type { LegalDocument, LegalLocale } from '../types';
import { CONSENT_DOCUMENTS_DATE, CONSENT_DOCUMENTS_VERSION } from './dates';

const en: LegalDocument = {
  badge: 'Children & Guardians',
  effectiveDate: CONSENT_DOCUMENTS_DATE,
  footer:
    'Parents, guardians and schools may contact privacy@tuturuuu.com. This notice requires legal review by Vietnamese counsel before final publication.',
  highlightedWord: 'Guardian Notice',
  kind: 'children-notice',
  locale: 'en',
  publishedDate: CONSENT_DOCUMENTS_DATE,
  reviewRequired: true,
  sections: [
    {
      id: 'children-age-rules',
      icon: 'users',
      tone: 'purple',
      title: 'Who can create an account',
      content: `- **16 and over:** you can create an account yourself.
- **13 to 15:** an account needs the consent of a parent or legal guardian as well as your own. Until guardian confirmation is available in the product, people in this age group are not allowed to sign up on their own.
- **Under 13:** only an account set up and managed by a school or organisation that has obtained a parent's or guardian's consent.

Vietnamese law treats everyone under 16 as a child and requires the consent of both the child (from age 7) and a parent or guardian to process a child's personal data. These rules apply to everyone, wherever they live.`,
    },
    {
      id: 'children-age-check',
      icon: 'shield',
      tone: 'blue',
      title: 'Age',
      content: `Tuturuuu does not check age when you sign up today, and does not ask for your date of birth. You are responsible for following the age rules above. We do not ask for identity documents or biometric data to check age.`,
    },
    {
      id: 'children-protections',
      icon: 'lock',
      tone: 'green',
      title: 'Under-18s',
      content: `Tuturuuu does not check age today, so it does not apply separate settings to people under 18. Product email is off by default for everyone. Tuturuuu does not sell children's data or use it for personalised advertising.`,
    },
    {
      id: 'children-guardians',
      icon: 'scale',
      tone: 'amber',
      title: 'Parents, guardians and schools',
      content: `A parent or guardian exercises a child's data rights on the child's behalf: to see, correct or delete the child's data, or to withdraw consent. Schools and organisations that manage accounts for students are responsible for obtaining and keeping the required consent of parents or guardians, and for the content they place in their workspace.

If you believe a child is using Tuturuuu without the required consent, write to privacy@tuturuuu.com. We will restrict the account and delete the child's data unless the required consent is given.`,
    },
  ],
  summaryDescription: 'Age rules for young people on Tuturuuu.',
  summaryRows: [
    { topic: '16+', summary: 'Can sign up on their own.' },
    { topic: '13–15', summary: 'Need a parent or guardian to consent too.' },
    { topic: 'Under 13', summary: 'School or organisation accounts only.' },
    { topic: 'Age check', summary: 'Not in place yet.' },
  ],
  summaryTitle: 'Age rules at a glance',
  title: 'Children and',
  version: CONSENT_DOCUMENTS_VERSION,
};

const vi: LegalDocument = {
  ...en,
  badge: 'Trẻ em và người giám hộ',
  footer:
    'Cha mẹ, người giám hộ và nhà trường có thể liên hệ privacy@tuturuuu.com. Thông báo cần được rà soát pháp lý bởi luật sư Việt Nam trước khi công bố chính thức.',
  highlightedWord: 'cha mẹ, người giám hộ',
  locale: 'vi',
  sections: [
    {
      id: 'children-age-rules',
      icon: 'users',
      tone: 'purple',
      title: 'Ai có thể tạo tài khoản',
      content: `- **Từ đủ 16 tuổi:** bạn có thể tự tạo tài khoản.
- **Từ đủ 13 đến dưới 16 tuổi:** tài khoản cần sự đồng ý của cha mẹ hoặc người giám hộ hợp pháp, cùng với sự đồng ý của chính bạn. Cho đến khi sản phẩm hỗ trợ xác nhận của người giám hộ, người trong độ tuổi này không được tự đăng ký.
- **Dưới 13 tuổi:** chỉ sử dụng tài khoản do nhà trường hoặc tổ chức tạo và quản lý, khi tổ chức đó đã có sự đồng ý của cha mẹ hoặc người giám hộ.

Pháp luật Việt Nam coi người dưới 16 tuổi là trẻ em và yêu cầu sự đồng ý của cả trẻ em (từ đủ 7 tuổi) và cha mẹ hoặc người giám hộ khi xử lý dữ liệu cá nhân của trẻ em. Các quy định này áp dụng cho mọi người dùng, dù ở bất kỳ đâu.`,
    },
    {
      id: 'children-age-check',
      icon: 'shield',
      tone: 'blue',
      title: 'Độ tuổi',
      content: `Hiện tại Tuturuuu chưa kiểm tra độ tuổi khi bạn đăng ký và không hỏi ngày sinh. Bạn có trách nhiệm tuân thủ các quy định về độ tuổi nêu trên. Chúng tôi không yêu cầu giấy tờ tùy thân hay dữ liệu sinh trắc học để kiểm tra độ tuổi.`,
    },
    {
      id: 'children-protections',
      icon: 'lock',
      tone: 'green',
      title: 'Người dưới 18 tuổi',
      content: `Tuturuuu hiện chưa kiểm tra độ tuổi nên chưa áp dụng thiết lập riêng cho người dưới 18 tuổi. Theo mặc định, email sản phẩm được tắt cho mọi người dùng. Tuturuuu không bán dữ liệu của trẻ em và không sử dụng dữ liệu đó cho quảng cáo cá nhân hóa.`,
    },
    {
      id: 'children-guardians',
      icon: 'scale',
      tone: 'amber',
      title: 'Cha mẹ, người giám hộ và nhà trường',
      content: `Cha mẹ hoặc người giám hộ thực hiện quyền đối với dữ liệu của trẻ em thay cho trẻ: xem, chỉnh sửa, xóa dữ liệu hoặc rút lại sự đồng ý. Nhà trường và tổ chức quản lý tài khoản cho học sinh có trách nhiệm có được và lưu giữ sự đồng ý cần thiết của cha mẹ hoặc người giám hộ, và chịu trách nhiệm về nội dung đưa vào không gian làm việc của mình.

Nếu bạn cho rằng một trẻ em đang sử dụng Tuturuuu khi chưa có sự đồng ý cần thiết, hãy gửi thư tới privacy@tuturuuu.com. Chúng tôi sẽ hạn chế tài khoản và xóa dữ liệu của trẻ, trừ khi có được sự đồng ý cần thiết.`,
    },
  ],
  summaryDescription: 'Quy định độ tuổi đối với người trẻ trên Tuturuuu.',
  summaryRows: [
    { topic: 'Từ đủ 16 tuổi', summary: 'Có thể tự đăng ký.' },
    {
      topic: '13–15 tuổi',
      summary: 'Cần thêm sự đồng ý của cha mẹ, người giám hộ.',
    },
    {
      topic: 'Dưới 13 tuổi',
      summary: 'Chỉ dùng tài khoản của trường hoặc tổ chức.',
    },
    { topic: 'Kiểm tra độ tuổi', summary: 'Chưa áp dụng.' },
  ],
  summaryTitle: 'Tóm tắt quy định độ tuổi',
  title: 'Thông báo dành cho trẻ em và',
};

export const CHILDREN_NOTICE_DOCUMENTS: Record<LegalLocale, LegalDocument> = {
  en,
  vi,
};

import type { DemoReadiness } from './readiness-types';

export const WORKSHOP = {
  label: 'EduFest workshop hub',
  url: 'https://tuturuuu.com/workshops/edufest-2026',
};
export const CLASS_JOIN = {
  label: 'Class join link',
  url: 'https://ttr.gg/edufest',
};
export const BOOTH_HALL = {
  label: 'Booth hall',
  url: 'https://showcase.ieeai.net/edufest',
};
export const MEET_QA_BUILD = {
  label: 'Production build checked in QA',
  url: 'https://github.com/tutur3u/platform/commit/a749c94d19598f10c1b692f54851fd76d7b683af',
};
export const RELEASE_PIN = {
  label: 'Platform release candidate',
  url: 'https://github.com/tutur3u/platform/commit/a9060f3243cb13f04619a10dc59a1dc9b98442cb',
};
const MEET_DEPLOY = {
  label: 'Meet Cloudflare workflow',
  url: 'https://github.com/tutur3u/platform/actions/runs/46362549376',
};
const MEET_AI_SOURCE = {
  label: 'Meet AI implementation',
  url: 'https://github.com/tutur3u/platform/tree/a9060f3243cb13f04619a10dc59a1dc9b98442cb/packages/meet-core/src/features/meeting-ai',
};
const ADMIN_SOURCE = {
  label: 'Platform admin source',
  url: 'https://github.com/tutur3u/platform/tree/a9060f3243cb13f04619a10dc59a1dc9b98442cb/apps/admin',
};
const REVIEWED_AT = '2026-11-30T12:55:00+07:00';
const DRESS_REHEARSAL_AT = '2026-12-02T10:00:00+07:00';

export const EDUFEST_PROGRAM_READINESS: readonly DemoReadiness[] = [
  {
    id: 'workshop-4-rehearsal',
    segment: 's0',
    product: 'platform',
    feature: { en: 'Workshop 4 rehearsal', vi: 'Tập duyệt Workshop 4' },
    status: 'at_risk',
    ownerLane: 'Workshop team',
    lastVerifiedAt: DRESS_REHEARSAL_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: '2 Dec dress rehearsal verified the Meet poll, transcript, ended-room notes and an Upskii assessment. Eligible guest admission and the linked live class still need a rehearsal pass.',
      vi: 'Buổi tổng duyệt 2/12 đã xác minh bình chọn, bản chép lời và ghi chú sau cuộc họp trong Meet, cùng một bài đánh giá Upskii. Cần tập duyệt thêm bước cho khách đủ điều kiện vào phòng và lớp trực tuyến đã liên kết.',
    },
    fallback: {
      en: 'Use the delivered deck, show the Upskii QR separately and take notes manually.',
      vi: 'Dùng slide đã bàn giao, chiếu mã QR Upskii riêng và ghi chú thủ công.',
    },
  },
  {
    id: 'workshop-4-event',
    segment: 's0',
    product: 'platform',
    feature: { en: 'Workshop 4 at RMIT', vi: 'Workshop 4 tại RMIT' },
    status: 'at_risk',
    ownerLane: 'Workshop team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: 'Sat 5 Dec, 10:00–10:45 ICT, for 60 attendees. Before opening, verify load of at least 70, 60 Google sign-ins from one NAT, and AI funded by IEEAI without personal credentials.',
      vi: 'Thứ Bảy 5/12, 10:00–10:45, cho 60 người tham dự. Trước giờ mở cửa, xác minh tải ít nhất 70 người, 60 lượt đăng nhập Google qua cùng một NAT và AI do IEEAI chi trả mà không cần thông tin xác thực cá nhân.',
    },
    fallback: {
      en: 'Keep the deck and external class QR available for the walkthrough.',
      vi: 'Chuẩn bị slide và mã QR lớp riêng để trình diễn.',
    },
  },
  {
    id: 'ieeai-funded-ai',
    segment: 's3',
    product: 'upskii',
    feature: {
      en: 'AI funded by IEEAI without personal credentials',
      vi: 'AI do IEEAI chi trả, không cần thông tin xác thực cá nhân',
    },
    status: 'at_risk',
    ownerLane: 'Upskii team + Platform team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP, RELEASE_PIN],
    blocker: {
      en: 'Verify the workshop AI flow and IEEAI billing on the serving release before 5 Dec at 10:00 ICT.',
      vi: 'Xác minh luồng AI của workshop và thanh toán qua IEEAI trên bản đang chạy trước 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Use a prepared lesson plan if AI generation is unavailable.',
      vi: 'Dùng giáo án đã chuẩn bị nếu không tạo được bằng AI.',
    },
  },
  {
    id: 'edufest-ui-release',
    segment: null,
    product: 'platform',
    feature: {
      en: 'EduFest site release',
      vi: 'Bản phát hành giao diện EduFest',
    },
    status: 'ready',
    ownerLane: 'EduFest team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: '5981aad is live with aligned cards, text and outline fixes, a Tab roster from the server with full names, one pill switcher and a capped hero. Check the serving UI during the 30 Nov rehearsal.',
      vi: '5981aad đã chạy với thẻ căn chỉnh, sửa chữ và viền bị cắt, danh sách Tab lấy đầy đủ họ tên từ máy chủ, một nút chuyển dạng viên và giới hạn phần đầu trang. Kiểm tra giao diện trong buổi tập duyệt 30/11.',
    },
    fallback: {
      en: 'Open the public workshop agenda if the overview is unavailable.',
      vi: 'Mở chương trình workshop công khai nếu không vào được trang tổng quan.',
    },
  },
  {
    id: 'edufest-footer-icons',
    segment: null,
    product: 'platform',
    feature: {
      en: 'EduFest footer icons',
      vi: 'Biểu tượng chân trang EduFest',
    },
    status: 'pending_fix',
    ownerLane: 'EduFest team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: 'In progress. Check the published footer before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Đang thực hiện. Kiểm tra chân trang sau khi phát hành trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Use the workshop hub navigation.',
      vi: 'Dùng điều hướng của trang workshop.',
    },
  },
  {
    id: 'edufest-auto-explore',
    segment: null,
    product: 'platform',
    feature: {
      en: 'Remove automatic Explore navigation',
      vi: 'Bỏ tự động chuyển sang Khám phá',
    },
    status: 'pending_fix',
    ownerLane: 'EduFest team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: 'In progress. Verify the entry behavior before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Đang thực hiện. Xác minh hành vi khi mở trang trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Open the workshop agenda directly.',
      vi: 'Mở trực tiếp chương trình workshop.',
    },
  },
  {
    id: 'upskii-production-release',
    segment: 's2',
    product: 'upskii',
    feature: {
      en: 'Upskii production release',
      vi: 'Bản phát hành Upskii trên production',
    },
    status: 'ready',
    ownerLane: 'Upskii team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [CLASS_JOIN, WORKSHOP],
    blocker: {
      en: 'b800ea502 is live with AI Studio, redesigned class and lesson pages, Start inside the button, and optimistic settings. Verify signed-in steps 3–10 and 15 during the 30 Nov rehearsal, 13:30–15:00 ICT.',
      vi: 'b800ea502 đã chạy với AI Studio, giao diện lớp và bài học mới, thao tác Bắt đầu trong nút và cài đặt cập nhật tức thì. Xác minh các bước 3–10 và 15 sau đăng nhập trong buổi tập duyệt 13:30–15:00 ngày 30/11.',
    },
    fallback: {
      en: 'Use the prepared materials for any signed-in step that fails.',
      vi: 'Dùng tài liệu đã chuẩn bị nếu có bước sau đăng nhập không hoạt động.',
    },
  },
  {
    id: 'upskii-export-deploy',
    segment: null,
    product: 'upskii',
    feature: {
      en: 'Upskii lesson-plan PDF and DOCX export',
      vi: 'Xuất giáo án PDF và DOCX trên Upskii',
    },
    status: 'pending_fix',
    ownerLane: 'Upskii team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: '44f6e064b is in the deploy queue with the hydration fix and PDF/DOCX export supporting Markdown and LaTeX. Verify both formats before the recap bundle deadline on 2 Dec at 12:00 ICT.',
      vi: '44f6e064b đang chờ triển khai với bản sửa hydration và xuất PDF/DOCX hỗ trợ Markdown, LaTeX. Xác minh cả hai định dạng trước hạn gói tổng kết lúc 12:00 ngày 2/12.',
    },
    fallback: {
      en: 'Keep a prepared lesson-plan copy for the recap.',
      vi: 'Chuẩn bị sẵn một bản giáo án cho phần tổng kết.',
    },
  },
  {
    id: 'lesson-plan-recap-b',
    segment: null,
    product: 'upskii',
    feature: {
      en: 'Lesson-plan export bundle B for the recap',
      vi: 'Gói B xuất giáo án cho phần tổng kết',
    },
    status: 'at_risk',
    ownerLane: 'Workshop team + Upskii team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [WORKSHOP],
    blocker: {
      en: 'Due Wed 2 Dec at 12:00 ICT. Verify and prepare the PDF and DOCX lesson-plan export files for the recap.',
      vi: 'Hạn 12:00 thứ Tư 2/12. Xác minh và chuẩn bị tệp xuất giáo án PDF và DOCX cho phần tổng kết.',
    },
    fallback: {
      en: 'Use the prepared PDF and DOCX lesson plan if the export is delayed.',
      vi: 'Dùng giáo án PDF và DOCX đã chuẩn bị nếu tính năng xuất bị chậm.',
    },
  },
  {
    id: 'ieeai-admin-parity',
    segment: null,
    product: 'platform',
    feature: {
      en: 'IEEAI admin feature parity',
      vi: 'Đồng bộ tính năng quản trị IEEAI',
    },
    status: 'new_feature',
    ownerLane: 'IEEAI team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [ADMIN_SOURCE],
    blocker: {
      en: 'Port to ieeai.net/admin is in progress. First slice targets 30 Nov at 13:30 ICT and full parity targets 15:00 ICT.',
      vi: 'Đang chuyển tính năng sang ieeai.net/admin. Phần đầu dự kiến lúc 13:30 ngày 30/11, đầy đủ dự kiến lúc 15:00.',
    },
    fallback: {
      en: 'Use the current organiser workflow until the new admin surface is verified.',
      vi: 'Dùng quy trình hiện tại của ban tổ chức cho đến khi xác minh trang quản trị mới.',
    },
  },
  {
    id: 'meet-ai-availability',
    segment: 's7',
    product: 'meet',
    feature: {
      en: 'Meet AI availability for QA and IEEAI',
      vi: 'Phạm vi sử dụng Meet AI cho QA và IEEAI',
    },
    status: 'ready',
    ownerLane: 'Meet team + Platform team',
    lastVerifiedAt: '2026-11-30T12:25:00+07:00',
    evidence: [MEET_QA_BUILD, MEET_AI_SOURCE],
    blocker: {
      en: 'The QA and IEEAI allowlist is live on Meet and Realtime. QA notes availability passed after the audience setting. Recheck if the serving deployment changes during the 30 Nov rehearsal.',
      vi: 'Danh sách cho phép QA và IEEAI đã hoạt động trên Meet và Realtime. QA xác minh tính sẵn sàng của ghi chú sau khi cập nhật cài đặt đối tượng. Kiểm tra lại nếu bản đang chạy đổi trong buổi tập duyệt 30/11.',
    },
    fallback: {
      en: 'Keep the manual-notes plan until capture and sharing are verified.',
      vi: 'Dùng phương án ghi chú thủ công cho đến khi xác minh thu âm và chia sẻ.',
    },
  },
  {
    id: 'meet-transcript-fix-413',
    segment: 's7',
    product: 'meet',
    feature: {
      en: 'Live transcript and AI notes',
      vi: 'Chép lời trực tiếp và ghi chú AI',
    },
    status: 'at_risk',
    ownerLane: 'Meet team',
    lastVerifiedAt: DRESS_REHEARSAL_AT,
    evidence: [WORKSHOP, MEET_AI_SOURCE],
    blocker: {
      en: 'The 2 Dec production rehearsal transcribed a 10-second audio sample and generated meeting notes. Recheck sustained audio capture and notes in the workshop room before 5 Dec at 10:00 ICT.',
      vi: 'Buổi tổng duyệt trên production ngày 2/12 đã chép lời mẫu âm thanh 10 giây và tạo ghi chú cuộc họp. Kiểm tra lại việc thu âm liên tục và tạo ghi chú trong phòng workshop trước 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Take notes manually if audio capture or generated notes are unavailable.',
      vi: 'Ghi chú thủ công nếu không thu âm hoặc tạo ghi chú tự động được.',
    },
  },
  {
    id: 'meet-notes-sharing',
    segment: 's7',
    product: 'meet',
    feature: { en: 'Meet notes sharing', vi: 'Chia sẻ ghi chú trong Meet' },
    status: 'pending_fix',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-30T12:25:00+07:00',
    evidence: [MEET_QA_BUILD, MEET_AI_SOURCE],
    blocker: {
      en: 'In-call host sharing was denied in QA. Capture the presenter HTTP error and verify both controls before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'QA xác nhận chủ phòng bị từ chối chia sẻ trong cuộc họp. Thu thập lỗi HTTP của người trình bày và xác minh cả hai thao tác trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Keep notes sharing off and take notes manually.',
      vi: 'Tắt chia sẻ ghi chú và ghi chú thủ công.',
    },
  },
  {
    id: 'meet-mira-one-step',
    segment: null,
    product: 'mira',
    feature: {
      en: 'One-step Mira consent in Meet',
      vi: 'Đồng ý dùng Mira trong Meet qua một bước',
    },
    status: 'new_feature',
    ownerLane: 'Meet team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [MEET_AI_SOURCE, MEET_DEPLOY],
    blocker: {
      en: 'The dialog for the 18+ audience setting, terms and enabling Mira is in review. Verify it before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Hộp thoại gộp cài đặt đối tượng từ 18 tuổi, điều khoản và bật Mira đang được rà soát. Xác minh trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Use the current Meeting settings flow when eligible.',
      vi: 'Dùng luồng Cài đặt cuộc họp hiện tại khi đủ điều kiện.',
    },
  },
  {
    id: 'meet-consent-pending-list',
    segment: null,
    product: 'meet',
    feature: {
      en: 'Pending participant consent in Meet',
      vi: 'Danh sách người tham gia chưa phản hồi đồng ý trong Meet',
    },
    status: 'pending_fix',
    ownerLane: 'Meet team',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [MEET_AI_SOURCE],
    blocker: {
      en: 'The pending-list fix is planned after the 30 Nov rehearsal ends at 15:00 ICT. Verify it before Workshop 4.',
      vi: 'Bản sửa danh sách chờ dự kiến sau khi buổi tập duyệt kết thúc lúc 15:00 ngày 30/11. Xác minh trước Workshop 4.',
    },
    fallback: {
      en: 'Use manual notes while live transcription is unavailable.',
      vi: 'Ghi chú thủ công khi chưa thể chép lời trực tiếp.',
    },
  },
  {
    id: 'platform-pin-2c',
    segment: null,
    product: 'platform',
    feature: {
      en: 'Platform release PIN_2c',
      vi: 'Đợt phát hành nền tảng PIN_2c',
    },
    status: 'at_risk',
    ownerLane: 'Platform deploy',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [RELEASE_PIN, MEET_DEPLOY],
    blocker: {
      en: 'Pinned to a9060f3243. Deploy Web, apply migrations, then run the Meet job. Target 30 Nov around 14:00 ICT. Releases may land during rehearsal.',
      vi: 'Ghim a9060f3243. Triển khai Web, áp dụng migration rồi chạy tác vụ Meet. Dự kiến khoảng 14:00 ngày 30/11. Bản phát hành có thể lên trong lúc tập duyệt.',
    },
    fallback: {
      en: 'Keep the current rehearsal fallbacks until the serving release passes its checks.',
      vi: 'Duy trì phương án dự phòng hiện tại cho đến khi bản đang chạy qua kiểm tra.',
    },
  },
  {
    id: 'easy-center-email-unpaid',
    segment: null,
    product: 'platform',
    feature: {
      en: 'Easy Center email and unpaid invoice fixes',
      vi: 'Sửa email và hóa đơn chưa thanh toán của Easy Center',
    },
    status: 'at_risk',
    ownerLane: 'Platform deploy',
    lastVerifiedAt: REVIEWED_AT,
    evidence: [RELEASE_PIN],
    blocker: {
      en: 'Both fixes ride PIN_2c, targeting 30 Nov around 14:00 ICT. Verify email and unpaid invoices after the serving release is confirmed.',
      vi: 'Cả hai bản sửa nằm trong PIN_2c, dự kiến khoảng 14:00 ngày 30/11. Xác minh email và hóa đơn chưa thanh toán sau khi xác nhận bản phát hành đang chạy.',
    },
    fallback: {
      en: 'Use the current invoice workflow until the production checks pass.',
      vi: 'Dùng quy trình hóa đơn hiện tại cho đến khi kiểm tra trên production đạt.',
    },
  },
];

/**
 * EduFest demo readiness based on production checks and release receipts.
 * The board sits behind the staff gate. Keep all entries publishable in the
 * open-source repository, using team names, public links and no personal data.
 */
import {
  BOOTH_HALL,
  CLASS_JOIN,
  EDUFEST_PROGRAM_READINESS,
  MEET_QA_BUILD,
  RELEASE_PIN,
  WORKSHOP,
} from './readiness-program-data';
import type { DemoReadiness } from './readiness-types';

export const EDUFEST_READINESS: readonly DemoReadiness[] = [
  {
    id: 'upskii-sign-in',
    segment: 's0',
    product: 'upskii',
    feature: {
      en: 'Student sign-in and class join',
      vi: 'Học viên đăng nhập và vào lớp',
    },
    status: 'at_risk',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-30T12:05:10+07:00',
    evidence: [CLASS_JOIN],
    blocker: {
      en: 'Before Workshop 4 on 5 Dec at 10:00 ICT, verify a production student session, class join and 60 Google sign-ins from one NAT. QA sign-in was rate-limited. Attendee impact and venue Wi-Fi are unverified.',
      vi: 'Trước Workshop 4 lúc 10:00 ngày 5/12, xác minh phiên học viên, thao tác vào lớp và 60 lượt đăng nhập Google qua cùng một NAT trên production. QA bị giới hạn tần suất đăng nhập. Chưa xác minh ảnh hưởng đến người tham dự và Wi-Fi hội trường.',
    },
    fallback: {
      en: 'Floor helpers hand out backup account cards; ask phones to use mobile data.',
      vi: 'Hỗ trợ viên phát thẻ tài khoản dự phòng; nhờ người tham gia dùng dữ liệu di động.',
    },
  },
  {
    id: 'short-link',
    segment: 's0',
    product: 'platform',
    feature: {
      en: 'ttr.gg/edufest opens the class join',
      vi: 'ttr.gg/edufest mở trang vào lớp',
    },
    status: 'ready',
    ownerLane: 'Platform team',
    lastVerifiedAt: '2026-11-29T22:09:00+07:00',
    evidence: [CLASS_JOIN],
    blocker: {
      en: 'Recheck the destination before Workshop 4 opens on 5 Dec at 10:00 ICT.',
      vi: 'Kiểm tra lại đích của liên kết trước khi Workshop 4 bắt đầu lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Project the class QR code and read the full class URL aloud.',
      vi: 'Chiếu mã QR của lớp và đọc to đường dẫn đầy đủ.',
    },
  },
  {
    id: 'opening-slides',
    segment: 's1',
    product: 'platform',
    feature: { en: 'Opening slides', vi: 'Slide mở đầu' },
    status: 'at_risk',
    ownerLane: 'Workshop team',
    lastVerifiedAt: '2026-11-29T22:31:00+07:00',
    evidence: [
      {
        label: 'S1 walkthrough',
        url: 'https://tuturuuu.com/workshops/edufest-2026/prep/overview/walkthroughs/walkthrough-s1',
      },
    ],
    blocker: {
      en: 'The deck and run sheet are delivered. Rehearse the opening on 30 Nov, 13:30–15:00 ICT.',
      vi: 'Đã bàn giao slide và kịch bản. Tập duyệt phần mở đầu từ 13:30 đến 15:00 ngày 30/11.',
    },
    fallback: {
      en: 'Open with the public workshop page agenda on the projector.',
      vi: 'Mở đầu bằng phần chương trình trên trang workshop công khai.',
    },
  },
  {
    id: 'guided-tutor',
    segment: 's2',
    product: 'upskii',
    feature: {
      en: 'Guided AI tutor and three-question quiz',
      vi: 'Gia sư AI chế độ gợi ý và bài kiểm tra 3 câu',
    },
    status: 'ready',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-29T01:18:00+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'Verify the signed-in tutor flow during the 30 Nov rehearsal, 13:30–15:00 ICT.',
      vi: 'Xác minh luồng gia sư sau khi đăng nhập trong buổi tập duyệt 13:30–15:00 ngày 30/11.',
    },
    fallback: {
      en: 'Use the interactive demo on the public page (labelled demo data).',
      vi: 'Dùng bản demo tương tác trên trang công khai (ghi rõ dữ liệu mẫu).',
    },
  },
  {
    id: 'class-lessons-load',
    segment: 's2',
    product: 'upskii',
    feature: { en: 'Class lessons load', vi: 'Tải danh sách bài học của lớp' },
    status: 'ready',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-30T00:40:00+07:00',
    evidence: [CLASS_JOIN],
    blocker: {
      en: 'Verify the redesigned class and lesson pages during the 30 Nov rehearsal, 13:30–15:00 ICT.',
      vi: 'Xác minh giao diện lớp và bài học mới trong buổi tập duyệt 13:30–15:00 ngày 30/11.',
    },
    fallback: {
      en: 'Keep Lesson 2 open in a tab on the presenter device before doors.',
      vi: 'Mở sẵn Bài 2 trong một tab trên máy người trình bày trước giờ mở cửa.',
    },
  },
  {
    id: 'teacher-seat',
    segment: 's3',
    product: 'upskii',
    feature: {
      en: 'Teacher seat: AI lesson and quiz results',
      vi: 'Góc giáo viên: bài học AI và kết quả kiểm tra',
    },
    status: 'at_risk',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-30T00:40:00+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'The 30 Nov rehearsal, 13:30–15:00 ICT, is the signed-in check for lesson creation, publishing, preview and assessment scores.',
      vi: 'Buổi tập duyệt 13:30–15:00 ngày 30/11 xác minh các bước tạo, xuất bản và xem trước bài học cùng điểm kiểm tra sau khi đăng nhập.',
    },
    fallback: {
      en: 'Cover the outline and the results on one slide in two minutes.',
      vi: 'Trình bày dàn ý và kết quả trên một slide trong hai phút.',
    },
  },
  {
    id: 'teacher-session-expiry',
    segment: 's3',
    product: 'upskii',
    feature: {
      en: 'Teacher session after expiry',
      vi: 'Phiên giáo viên sau khi hết hạn',
    },
    status: 'pending_fix',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-29T00:58:00+07:00',
    evidence: [CLASS_JOIN],
    blocker: {
      en: 'Recheck production session recovery before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Kiểm tra lại khôi phục phiên trên production trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Sign the teacher account in fresh at 09:30.',
      vi: 'Đăng nhập lại tài khoản giáo viên lúc 09:30.',
    },
  },
  {
    id: 'start-live-class',
    segment: 's4',
    product: 'upskii',
    feature: {
      en: 'Start live class: Upskii to Meet',
      vi: 'Bắt đầu lớp trực tiếp: Upskii sang Meet',
    },
    status: 'at_risk',
    ownerLane: 'Upskii team + Platform team',
    lastVerifiedAt: '2026-11-30T00:40:00+07:00',
    evidence: [RELEASE_PIN, CLASS_JOIN],
    blocker: {
      en: 'The account-linking fix is live. Verify the one-step link on the serving build during the 30 Nov rehearsal, 13:30–15:00 ICT.',
      vi: 'Bản sửa liên kết tài khoản đã hoạt động. Xác minh luồng liên kết một bước trên bản đang chạy trong buổi tập duyệt 13:30–15:00 ngày 30/11.',
    },
    fallback: {
      en: 'Start the room from tuturuuu.com/meet and project the Meet room QR.',
      vi: 'Mở phòng từ tuturuuu.com/meet và chiếu mã QR phòng Meet.',
    },
  },
  {
    id: 'meet-classroom-tools',
    segment: 's5',
    product: 'meet',
    feature: {
      en: 'Follow me, poll and Quiz Arena',
      vi: 'Follow me, bình chọn và Quiz Arena',
    },
    status: 'ready',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-30T12:25:00+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Production QA passed poll, Quiz Arena, timer and Follow me. Recheck if the serving build changes during the 30 Nov rehearsal, 13:30–15:00 ICT.',
      vi: 'QA trên production đã qua bình chọn, Quiz Arena, bộ đếm giờ và Follow me. Kiểm tra lại nếu bản đang chạy thay đổi trong buổi tập duyệt 13:30–15:00 ngày 30/11.',
    },
    fallback: {
      en: 'Use the three minutes of slack; run the team-quiz demo on the public page.',
      vi: 'Dùng ba phút dự phòng; chạy demo đố vui theo đội trên trang công khai.',
    },
  },
  {
    id: 'upskii-live-assessment',
    segment: 's5',
    product: 'upskii',
    feature: {
      en: 'Upskii live assessment',
      vi: 'Bài kiểm tra trực tiếp trên Upskii',
    },
    status: 'at_risk',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-29T01:42:00+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'Verify hosting, joining and scoring in Upskii during the 30 Nov rehearsal, 13:30–15:00 ICT. Show the class link or QR separately.',
      vi: 'Xác minh mở phòng, vào phòng và chấm điểm trên Upskii trong buổi tập duyệt 13:30–15:00 ngày 30/11. Chiếu liên kết hoặc mã QR lớp riêng.',
    },
    fallback: {
      en: 'Run the quiz round in Meet Quiz Arena instead.',
      vi: 'Chạy vòng đố trong Quiz Arena của Meet.',
    },
  },
  {
    id: 'meet-capacity',
    segment: 's5',
    product: 'meet',
    feature: {
      en: 'Workshop load of 70 or more',
      vi: 'Kiểm tra tải workshop với ít nhất 70 người',
    },
    status: 'at_risk',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-30T12:25:00+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'All 45 QA guests stayed connected for 8 minutes and 30 seconds. Verify 70 or more concurrent attendees and record latency before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Cả 45 khách QA giữ được kết nối trong 8 phút 30 giây. Xác minh ít nhất 70 người tham gia đồng thời và đo độ trễ trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Follow the Meet join fallback on the workshop preparation page.',
      vi: 'Làm theo phương án vào phòng Meet dự phòng trên trang chuẩn bị workshop.',
    },
  },
  {
    id: 'meet-live-qa',
    segment: 's6',
    product: 'meet',
    feature: {
      en: 'Live Q&A with votes',
      vi: 'Hỏi đáp trực tiếp có bình chọn',
    },
    status: 'at_risk',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-27T20:00:00+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Run the Q&A walkthrough on the serving build before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Kiểm tra luồng hỏi đáp trên bản đang chạy trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Take spoken questions; the 10:45–11:00 buffer absorbs overrun.',
      vi: 'Nhận câu hỏi trực tiếp; khung 10:45–11:00 bù thời gian.',
    },
  },
  {
    id: 'meet-notes-to-tasks',
    segment: 's7',
    product: 'tasks',
    feature: {
      en: 'AI notes to the class Tasks board',
      vi: 'Ghi chú AI vào bảng Tasks của lớp',
    },
    status: 'at_risk',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-30T12:25:00+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Audio uploads and in-call sharing failed in QA. Verify the notes-to-Tasks handoff before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'QA gặp lỗi khi tải âm thanh và chia sẻ trong cuộc họp. Xác minh việc gửi ghi chú sang Tasks trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Take notes manually and keep sharing off until transcription and notes sharing pass on the serving build.',
      vi: 'Ghi chú thủ công và tắt chia sẻ cho đến khi xác minh chép lời và chia sẻ ghi chú hoạt động trên bản đang chạy.',
    },
  },
  {
    id: 'mira-web-consent',
    segment: null,
    product: 'mira',
    feature: {
      en: 'Mira data consent on web',
      vi: 'Đồng ý dữ liệu Mira trên web',
    },
    status: 'ready',
    ownerLane: 'Platform deploy',
    lastVerifiedAt: '2026-11-29T22:19:00+07:00',
    evidence: [
      {
        label: 'Consent account binding',
        url: 'https://github.com/tutur3u/platform/commit/e4c1644498',
      },
    ],
    blocker: {
      en: 'Web consent is available. Check the separate Meet consent dialog rollout before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Đã có đồng ý dữ liệu trên web. Kiểm tra riêng việc triển khai hộp thoại đồng ý trong Meet trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: { en: 'Skip the Mira card.', vi: 'Bỏ qua thẻ Mira.' },
  },
  {
    id: 'mira-mobile',
    segment: null,
    product: 'mira',
    feature: { en: 'Mira on mobile', vi: 'Mira trên di động' },
    status: 'at_risk',
    ownerLane: 'Mobile team',
    lastVerifiedAt: '2026-11-29T22:49:00+07:00',
    evidence: [RELEASE_PIN],
    blocker: {
      en: 'Android sign-in, consent and settings passed. Recheck a Mira reply after the platform release and before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Android đã qua đăng nhập, đồng ý dữ liệu và cài đặt. Kiểm tra lại phản hồi Mira sau đợt phát hành nền tảng và trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Show Mira on the web instead.',
      vi: 'Trình diễn Mira trên web.',
    },
  },
  {
    id: 'booth-hall',
    segment: null,
    product: 'booth',
    feature: { en: 'EduFest booth hall', vi: 'Gian triển lãm EduFest' },
    status: 'ready',
    ownerLane: 'Booth hall team',
    lastVerifiedAt: '2026-11-29T23:13:00+07:00',
    evidence: [BOOTH_HALL],
    blocker: {
      en: 'Voting opens automatically on Sat 5 Dec, 08:30–11:45 ICT, with a live countdown until then.',
      vi: 'Bình chọn tự động mở vào thứ Bảy 5/12, 08:30–11:45 (giờ Việt Nam), có đồng hồ đếm ngược đến lúc đó.',
    },
    fallback: {
      en: 'The legacy host edufest.ttr.gg/edufest serves the same release.',
      vi: 'Tên miền cũ edufest.ttr.gg/edufest phục vụ cùng bản phát hành.',
    },
  },
  {
    id: 'booth-admin-sign-in',
    segment: null,
    product: 'booth',
    feature: {
      en: 'Booth hall organiser sign-in',
      vi: 'Ban tổ chức đăng nhập trang quản trị gian triển lãm',
    },
    status: 'at_risk',
    ownerLane: 'Booth hall team',
    lastVerifiedAt: '2026-11-30T00:02:00+07:00',
    evidence: [BOOTH_HALL],
    blocker: {
      en: 'Each organiser and admin signs in once before 3 Dec to confirm their role and see the voting window status.',
      vi: 'Mỗi người trong ban tổ chức và quản trị đăng nhập một lần trước ngày 3/12 để xác nhận vai trò và xem trạng thái khung giờ bình chọn.',
    },
    fallback: {
      en: 'The booth hall team operates the voting controls on request.',
      vi: 'Nhóm gian triển lãm vận hành phần điều khiển bình chọn khi được yêu cầu.',
    },
  },
  {
    id: 'learner-ai-settings',
    segment: null,
    product: 'upskii',
    feature: { en: 'Learner AI settings', vi: 'Cài đặt AI cho học viên' },
    status: 'pending_fix',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-29T02:16:00+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'Upskii b800ea502 includes optimistic settings. Verify persistence in a signed-in session before Workshop 4 on 5 Dec at 10:00 ICT.',
      vi: 'Upskii b800ea502 cập nhật cài đặt tức thì trên giao diện. Xác minh cài đặt được lưu trong phiên đã đăng nhập trước Workshop 4 lúc 10:00 ngày 5/12.',
    },
    fallback: {
      en: 'Do not open learner AI settings on stage.',
      vi: 'Không mở cài đặt AI của học viên trên sân khấu.',
    },
  },
  {
    id: 'ai-studio-connection',
    segment: null,
    product: 'upskii',
    feature: {
      en: 'Google AI Studio connection in Integrations',
      vi: 'Kết nối Google AI Studio trong Tích hợp',
    },
    status: 'at_risk',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-29T02:16:00+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'AI Studio is live on b800ea502. Skip personal account setup in the 30 Nov rehearsal, 13:30–15:00 ICT.',
      vi: 'AI Studio đã chạy trên b800ea502. Bỏ qua bước thiết lập tài khoản cá nhân trong buổi tập duyệt 13:30–15:00 ngày 30/11.',
    },
    fallback: { en: 'Do not demo.', vi: 'Không trình diễn.' },
  },
  ...EDUFEST_PROGRAM_READINESS,
];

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
    status: 'ready',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [CLASS_JOIN],
    blocker: {
      en: 'The workshop door check confirmed the class short link and the preserved sign-in destination.',
      vi: 'Kiểm tra tại cửa workshop đã xác nhận liên kết rút gọn của lớp và trang đích sau khi đăng nhập được giữ đúng.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [CLASS_JOIN],
    blocker: null,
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'Rehearsals exercised the learner lesson, the tutor and the assessment. An event-day signed-in retest was outside this check.',
      vi: 'Các buổi tập duyệt đã chạy bài học của học viên, gia sư AI và bài kiểm tra. Lần kiểm tra lại sau khi đăng nhập vào ngày sự kiện nằm ngoài đợt xác minh này.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [CLASS_JOIN],
    blocker: {
      en: 'Rehearsals exercised the class lessons. An event-day signed-in retest was outside this check.',
      vi: 'Các buổi tập duyệt đã chạy danh sách bài học của lớp. Lần kiểm tra lại sau khi đăng nhập vào ngày sự kiện nằm ngoài đợt xác minh này.',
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
    status: 'ready',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [WORKSHOP],
    blocker: {
      en: 'Rehearsal exercised the teacher class flow and reached the lessons and assessments pages.',
      vi: 'Buổi tập duyệt đã chạy luồng lớp học của giáo viên và vào được trang bài học và bài kiểm tra.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [RELEASE_PIN, CLASS_JOIN],
    blocker: {
      en: 'Venue Wi-Fi and single guest admission passed. Bulk admission remains unverified; the next check is on 6 Dec at 09:00 ICT.',
      vi: 'Wi-Fi hội trường và việc cho một khách vào phòng đã đạt. Việc cho nhiều người vào cùng lúc vẫn chưa được xác minh; lần kiểm tra tiếp theo lúc 09:00 ngày 6/12.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Share and Quiz Arena were shown in rehearsals. A fresh full Meet QA pass remains open.',
      vi: 'Chia sẻ và Quiz Arena đã được trình diễn trong các buổi tập duyệt. Vẫn còn một lượt QA đầy đủ mới cho Meet.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Workshop capacity remains unverified; the next check is on 6 Dec at 09:00 ICT.',
      vi: 'Sức chứa của workshop vẫn chưa được xác minh; lần kiểm tra tiếp theo lúc 09:00 ngày 6/12.',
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
    status: 'ready',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Q&A was shown in rehearsals. A fresh full Meet QA pass remains open.',
      vi: 'Hỏi đáp đã được trình diễn trong các buổi tập duyệt. Vẫn còn một lượt QA đầy đủ mới cho Meet.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [MEET_QA_BUILD],
    blocker: {
      en: 'Rehearsal verified the notes after a meeting ends and a Tasks board. Saving a fresh note action to the class board is not yet independently verified.',
      vi: 'Buổi tập duyệt đã xác minh ghi chú sau khi kết thúc cuộc họp và một bảng Tasks. Việc lưu một mục hành động mới từ ghi chú vào bảng của lớp chưa được xác minh độc lập.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [
      {
        label: 'Consent account binding',
        url: 'https://github.com/tutur3u/platform/commit/e4c1644498',
      },
    ],
    blocker: {
      en: 'Presenter Mira consent and live transcription passed using the documented sequence. Acceptance of the latest live features remains open.',
      vi: 'Đồng ý dữ liệu Mira của người trình bày và chép lời trực tiếp đã đạt khi làm theo trình tự đã ghi lại. Việc nghiệm thu các tính năng trực tiếp mới nhất vẫn còn mở.',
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
    lastVerifiedAt: '2026-12-05T20:03:48+07:00',
    evidence: [BOOTH_HALL],
    blocker: {
      en: 'Voting closed as scheduled, the printed booth QR set passed and the final export matched all 55 booth totals.',
      vi: 'Bình chọn đã đóng đúng lịch, bộ mã QR in cho các gian đã đạt và bản xuất cuối cùng khớp tổng phiếu của cả 55 gian.',
    },
    fallback: {
      en: 'Voting is closed; the final export is the record of booth totals.',
      vi: 'Bình chọn đã đóng; bản xuất cuối cùng là kết quả chính thức của các gian.',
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

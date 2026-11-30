/**
 * EduFest 2026 demo readiness, curated after each signed-in check on
 * production. Rendered only behind the staff gate; this repository is open
 * source, so keep every field publishable: team or lane names (never
 * people), public links only, and no security or incident detail (say
 * "release hold" and track the cause privately).
 *
 * To update after a check: set `status`, `lastVerifiedAt` (ISO with +07:00),
 * `blocker` (null once cleared) and add evidence links. A check older than
 * STALE_AFTER_HOURS shows "Re-check due" on the board.
 */
import type { DemoReadiness } from './readiness-types';

const PLATFORM = 'https://github.com/tutur3u/platform';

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
    evidence: [],
    blocker: {
      en: 'QA sign-in checks were rate-limited. Impact on attendees is unverified. A production check still needs to confirm a student session and class join. Venue Wi-Fi is untested.',
      vi: 'Các lượt kiểm tra đăng nhập QA bị giới hạn tần suất. Chưa xác minh ảnh hưởng đến người tham dự. Cần kiểm tra trên môi trường thật để xác nhận học viên đăng nhập và vào lớp được. Chưa thử trên Wi-Fi hội trường.',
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
    evidence: [{ label: 'Short link', url: 'https://ttr.gg/edufest' }],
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
      en: 'Draft Vietnamese deck ready (11 slides); presenter to rehearse. The Drive download link follows.',
      vi: 'Bản nháp slide tiếng Việt đã sẵn sàng (11 slide); người trình bày cần tập dượt. Đường dẫn tải trên Drive sẽ được bổ sung.',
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
    evidence: [],
    blocker: null,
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
    evidence: [],
    blocker: null,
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
    evidence: [],
    blocker: {
      en: 'AI lesson drafts generate; publishing still leaves a draft, lesson cards link to the wrong page, and quiz results are unverified. Fixes in progress.',
      vi: 'Bản nháp bài học AI đã tạo được; xuất bản vẫn để ở dạng nháp, thẻ bài học dẫn sai trang và kết quả kiểm tra chưa được xác minh. Đang sửa.',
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
    evidence: [],
    blocker: {
      en: 'Fix ships in the current Upskii release; production re-check follows (E2E-AUTH-01).',
      vi: 'Bản sửa nằm trong đợt phát hành Upskii hiện tại; sẽ kiểm tra lại trên production (E2E-AUTH-01).',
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
    evidence: [],
    blocker: {
      en: 'Linking the teacher to a Tuturuuu account does not save after sign-in; fix in progress.',
      vi: 'Liên kết tài khoản Tuturuuu của giáo viên chưa được lưu sau khi đăng nhập; đang sửa.',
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
    status: 'at_risk',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-27T20:00:00+07:00',
    evidence: [
      {
        label: 'Meet Cloudflare run',
        url: `${PLATFORM}/actions/runs/46165834543`,
      },
    ],
    blocker: {
      en: 'Poll formats are live; Follow me and the Quiz Arena updates ship in the current Meet release, then a production check.',
      vi: 'Định dạng bình chọn đã hoạt động; Follow me và bản cập nhật Quiz Arena nằm trong đợt phát hành Meet hiện tại, sau đó kiểm tra trên production.',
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
    evidence: [],
    blocker: {
      en: 'Fixes ship in the current Upskii release; the full host, join and score run on production follows.',
      vi: 'Bản sửa nằm trong đợt phát hành Upskii hiện tại; sau đó chạy đầy đủ mở phòng, vào phòng và chấm điểm trên production.',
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
    feature: { en: '50 guests in one room', vi: '50 khách trong một phòng' },
    status: 'at_risk',
    ownerLane: 'Meet team',
    lastVerifiedAt: '2026-11-29T02:25:00+07:00',
    evidence: [],
    blocker: {
      en: 'The 50-person room check runs after the current Meet release, by 30 Nov 12:00.',
      vi: 'Kiểm tra phòng 50 người chạy sau đợt phát hành Meet hiện tại, trước 12:00 ngày 30/11.',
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
    evidence: [],
    blocker: {
      en: 'Q&A with votes is live; production check follows the current Meet release.',
      vi: 'Hỏi đáp có bình chọn đã hoạt động; kiểm tra trên production sau đợt phát hành Meet hiện tại.',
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
    lastVerifiedAt: '2026-11-27T20:00:00+07:00',
    evidence: [],
    blocker: {
      en: 'Transcription is live; note sharing ships in the current Meet release, then a production check.',
      vi: 'Chép lời đã hoạt động; chia sẻ ghi chú nằm trong đợt phát hành Meet hiện tại, sau đó kiểm tra trên production.',
    },
    fallback: {
      en: 'Use the presenter-only notes room (the primary plan).',
      vi: 'Dùng phòng ghi chú chỉ dành cho người trình bày (phương án chính).',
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
        url: `${PLATFORM}/commit/e4c1644498`,
      },
    ],
    blocker: null,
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
    evidence: [],
    blocker: {
      en: 'Sign-in, consent and settings pass on Android; Mira replies fail on the default model. Server fix in review.',
      vi: 'Đăng nhập, đồng ý dữ liệu và cài đặt đều đạt trên Android; Mira chưa trả lời được với mô hình mặc định. Bản sửa phía máy chủ đang được rà soát.',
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
    evidence: [
      { label: 'Booth hall', url: 'https://showcase.ieeai.net/edufest' },
    ],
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
    evidence: [],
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
    evidence: [],
    blocker: {
      en: 'The fix ships in the current Upskii release; production re-check follows.',
      vi: 'Bản sửa nằm trong đợt phát hành Upskii hiện tại; sẽ kiểm tra lại trên production.',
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
    status: 'new_feature',
    ownerLane: 'Upskii team',
    lastVerifiedAt: '2026-11-29T02:16:00+07:00',
    evidence: [],
    blocker: {
      en: 'In development; not part of the rehearsal.',
      vi: 'Đang phát triển; không có trong buổi tổng duyệt.',
    },
    fallback: { en: 'Do not demo.', vi: 'Không trình diễn.' },
  },
];

import type { Track } from '../../live/status.ts';
import { meetDecemberMilestone } from './meet-december.ts';
import { meetRecapSchedulingMilestone } from './meet-recap-scheduling.ts';

export const meetTrack: Track = {
  id: 'meet',
  name: 'Meet',
  summary:
    'Calls with Mira in the room, live activities, classes, and transcripts and notes, with event rooms on the way.',
  summaryVi:
    'Cuộc gọi có Mira trong phòng, hoạt động trực tiếp, lớp học, bản chép lời và ghi chú; phòng sự kiện sắp ra mắt.',
  milestones: [
    meetDecemberMilestone,
    meetRecapSchedulingMilestone,
    {
      id: 'meet-mira-attendee',
      title: 'Mira joins the meeting',
      titleVi: 'Mira tham gia cuộc họp',
      summary:
        'Mira as a participant on paid plans, with consent from the room.',
      summaryVi:
        'Mira tham gia cuộc gọi trên các gói trả phí, khi phòng đồng ý.',
      deliverables: [
        {
          id: 'meet-mira-tile',
          title:
            'Invite Mira to speak in the room, with her own tile and controls',
          titleVi:
            'Mời Mira cùng nói trong phòng, với ô hình và nút điều khiển riêng',
          prs: [],
          commits: [
            '9d303db4d700c582e9132ecb60708ac4a2c9035e',
            'c2e6d73daddb22486a771eb707c3bf8f5b3ad424',
            '99961a1bed6f49ac49c1f7d36c92df20fe9cbd76',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-mira-attendee',
          title: 'Mira as a room attendee that guests can address too',
          titleVi:
            'Mira là thành viên của phòng, khách mời cũng có thể hỏi Mira',
          prs: [],
          app: 'meet',
          fallback: 'in_progress',
        },
        {
          id: 'meet-mira-proactive',
          title:
            'Mira answers questions in the room chat and suggests next steps',
          titleVi:
            'Mira trả lời câu hỏi trong khung chat của phòng và gợi ý bước tiếp theo',
          prs: [],
          commits: ['1f106f5923af36918e2c4aaa1dbc47aa75fc0a13'],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-open-answers',
          title:
            "Short and long answer questions, with Mira summaries of consenting participants' responses",
          titleVi:
            'Câu hỏi dạng trả lời ngắn hoặc dài, có Mira tóm tắt câu trả lời của người tham gia đã đồng ý',
          prs: [],
          commits: [
            'bf0dcdd89d472547dbc572ddbd966e0dcad3c421',
            '655676550ae8dab15f686500d3d2ae4784b18d07',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-mira-room-language',
          title:
            "Set Mira's language per room, and pause or resume her from More",
          titleVi:
            'Đặt ngôn ngữ của Mira cho từng phòng, tạm dừng hoặc tiếp tục Mira từ mục Thêm',
          prs: [],
          commits: [
            '6b6897f39a94028524b85b1ba979f6658dac2173',
            '7a3df736cad630e089b9e2325dc6c95b14f90d75',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-ai-credit-source',
          title:
            'Hosts choose which workspace pays for meeting AI and its models',
          titleVi:
            'Chủ phòng chọn không gian làm việc trả phí AI cuộc họp và mô hình sử dụng',
          prs: [],
          commits: ['8085bb2d5edecaa320a67b776319fcfd342ccedf'],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-workspace-ai-keys',
          title: "Meeting AI on your workspace's own AI provider keys",
          titleVi:
            'AI cuộc họp dùng khóa nhà cung cấp AI riêng của không gian làm việc',
          prs: [],
          commits: ['76d34f7e3fa34b486bf9c1c7ca09416258c70a26'],
          app: 'meet',
          fallback: 'in_progress',
          access: 'selected',
        },
      ],
    },
    {
      id: 'meet-events-tools',
      title: 'Event rooms and room tools',
      titleVi: 'Phòng sự kiện và công cụ trong phòng',
      deliverables: [
        {
          id: 'meet-event-rooms',
          title:
            'Event rooms with a public join page, QR code and their own capacity',
          titleVi:
            'Phòng sự kiện có trang tham gia công khai, mã QR và sức chứa riêng',
          prs: [],
          commits: ['93b478387df16f0d442d2cb1a239bdf2c0f18f89'],
          app: 'meet',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'meet-question-bank',
          title: 'A workspace question bank and redesigned polls',
          titleVi:
            'Ngân hàng câu hỏi của không gian làm việc và bình chọn được thiết kế lại',
          prs: [],
          commits: [
            '6e4494d2c5a09bee068acc37837f5629c261934d',
            'fa8a94694722b86872df33590ed736782a803697',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-join-activity',
          title: "People who join open the host's current activity",
          titleVi: 'Người vào sau sẽ mở hoạt động chủ phòng đang dùng',
          prs: [],
          commits: ['0b1c2d0cd9956f262aecfed79c3598f999156bfb'],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-join-qr',
          title: 'Join QR code under More',
          titleVi: 'Mã QR tham gia nằm trong mục Thêm',
          prs: [],
          commits: ['0b1c2d0cd9956f262aecfed79c3598f999156bfb'],
          app: 'meet',
          fallback: 'in_progress',
        },
        {
          id: 'meet-call-short-links',
          title: 'Share a short link from a live call',
          titleVi: 'Chia sẻ liên kết ngắn ngay trong cuộc gọi',
          prs: [],
          app: 'meet',
          fallback: 'in_progress',
        },
        {
          id: 'meet-activity-presence',
          title:
            'See who is in each activity, and close it for you or for everyone',
          titleVi:
            'Xem ai đang ở trong từng hoạt động, đóng cho riêng bạn hoặc cho cả phòng',
          prs: [],
          commits: [
            'f26f6df8ccf84421f56bbe6b41d24da395ba049e',
            'ab492e31e8cab5c68a9d8babc5aed46c241c8b3b',
            '1d7ef293f5423f0f951484fffbe1259011b8b40f',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-activity-persist',
          title: 'Activities stay open and reopen where you left them',
          titleVi: 'Hoạt động được giữ lại và mở lại đúng chỗ bạn rời đi',
          prs: [],
          commits: ['1f135b675ec9e1370c5b2e959d9b6ecfb03617da'],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-activity-drafting',
          title:
            'Mira drafts flashcards, quiz games, icebreakers and assessments for hosts',
          titleVi:
            'Mira soạn sẵn thẻ ghi nhớ, trò chơi đố vui, hoạt động khởi động và bài kiểm tra cho chủ phòng',
          prs: [],
          commits: ['f39c31de356021f3b209d159ac5363a262cdb529'],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-people-transcript',
          title: 'Grouped People panel and a rebuilt transcript panel',
          titleVi:
            'Danh sách người tham gia chia theo nhóm và bảng chép lời được thiết kế lại',
          prs: [],
          commits: [
            '93fe9a9d8ec8b0770189105881ba38622b2e7faa',
            '121947882d2368529083dcef83b7d698d8ec5665',
            '8fba88cdc6516f07cf0f262b36d68f282e0cd8fb',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-settings-defaults',
          title: 'Rebuilt device settings and workspace-wide meeting defaults',
          titleVi:
            'Cài đặt thiết bị được làm lại và mặc định cuộc họp cho cả không gian làm việc',
          prs: [],
          commits: [
            'be8cc12ca8c82c36f842aa279f59e22c181f00e1',
            '4bea40a1191086ca490017259a90c4885c3ee63c',
            '8f0d698063e7cd81b45917c5a05a9d1140a25e7f',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-parley-activity',
          title: 'Parley role-play scenarios as a Meet activity',
          titleVi: 'Kịch bản nhập vai Parley thành một hoạt động trong Meet',
          prs: [],
          commits: [
            'f5b3efe8630ff29f65807ebc49a68e8cbbaffabd',
            '5fa75dcbe88b6659e8d32f725c06ae15f57d02f0',
            '443c454554b21921b55582833c3ec8d172c947d4',
          ],
          app: 'meet',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'meet-same-room-audio',
          title: 'Clear audio when several people join from the same room',
          titleVi: 'Âm thanh rõ khi nhiều người tham gia từ cùng một phòng',
          prs: [],
          commits: ['6b243849a907f0e53d8ea849d127d51ef7a0b36f'],
          app: 'meet',
          fallback: 'in_progress',
          access: 'selected',
        },
      ],
    },
    {
      id: 'meet-join',
      title: 'Joining and in-call experience',
      deliverables: [
        {
          id: 'meet-waiting-room',
          title: 'Pre-join waiting room with device controls and mic meter',
          prs: [7416, 7418, 7421],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-preparing',
          title: 'Minimal preparing screen with the Mira mark',
          prs: [7449, 7922],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-self-preview',
          title: 'Floating self-preview and calmer ended screen',
          prs: [7924],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-media-collab',
          title: 'Participants stay visible while collaborating',
          prs: [5935, 5918],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-personal-panel',
          title: 'Private tasks and calendar panel during calls',
          prs: [5816],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-guest-join',
          title: 'Guests join a class from a link without signing in',
          titleVi: 'Khách vào lớp bằng đường dẫn mà không cần đăng nhập',
          prs: [],
          app: 'meet',
          fallback: 'in_progress',
        },
      ],
    },
    {
      id: 'meet-transcripts',
      title: 'Transcripts and notes',
      deliverables: [
        {
          id: 'meet-transcription-consent',
          title: 'Transcription with clear consent',
          prs: [7266],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-transcription-quality',
          title: 'Better transcription, including solo meetings',
          prs: [7267],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-notes-tabs',
          title: 'Notes and transcript tabs on the meeting page',
          prs: [7283],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-transcript-access',
          title: 'Transcripts visible only to participants and admins',
          prs: [7293, 7276],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-auto-notes',
          title: 'Auto-generated notes when a meeting ends',
          prs: [],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-erase',
          title: 'Erase meeting transcripts on request',
          prs: [],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-action-items-roundtrip',
          title:
            'Meeting action items saved to a linked task board, with status back',
          titleVi:
            'Việc cần làm từ cuộc họp được lưu vào bảng công việc liên kết, kèm trạng thái',
          prs: [],
          app: 'meet',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'meet-records',
      title: 'Meeting records and follow-ups',
      titleVi: 'Biên bản cuộc họp và việc cần làm tiếp theo',
      summary: 'Every meeting keeps a record that links its notes and tasks.',
      summaryVi: 'Mỗi cuộc họp lưu lại hồ sơ liên kết ghi chú và công việc.',
      deliverables: [
        {
          id: 'meet-record-review',
          title: 'A meeting record with every action item saved in one review',
          titleVi:
            'Biên bản cuộc họp, lưu mọi việc cần làm chỉ trong một lần xem lại',
          prs: [],
          commits: [
            '7a9e435cbdd186a16e42d1a246975eceb0198c24',
            '4fb968c8158ea9df9304f871d8e893a6364d39bf',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-project-links',
          title:
            'Meetings linked to Projects, showing what changed since the last one',
          titleVi:
            'Cuộc họp gắn với Dự án, cho thấy điều gì đã thay đổi kể từ lần trước',
          prs: [],
          commits: [
            '138f8bc9750351fda832ce5df0dcd5e1f1246366',
            '8c74da1bbb873188cf2aaaef37e6194c58a55147',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-live-notes',
          title: 'Live transcript and notes panel, on for every workspace',
          titleVi:
            'Bảng ghi chép và bản ghi lời nói trực tiếp, bật cho mọi không gian làm việc',
          prs: [],
          commits: [
            '580deca552d119bec3ffb02c5afd2b6f53265e14',
            '42eddfa6a40f10f5affb7558fe6d244f135c40d6',
            '134724e6dfc362c1556008c5efc05296719d7845',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-per-speaker',
          title: "Per-speaker transcripts from each participant's microphone",
          titleVi:
            'Bản ghi theo từng người nói, từ micro của mỗi người tham gia',
          prs: [],
          commits: ['436d9c82b5831fb72bccc3c8797fb480702d59f9'],
          app: 'meet',
          fallback: 'in_progress',
          access: 'selected',
        },
      ],
    },
    {
      id: 'meet-mira',
      title: 'Mira and the assistant in calls',
      titleVi: 'Mira và trợ lý trong cuộc gọi',
      deliverables: [
        {
          id: 'meet-room-mira',
          title:
            "Mira in the room, with host acceptance and each person's choice at join",
          titleVi:
            'Mira trong phòng họp, cần chủ phòng chấp nhận và mỗi người tự chọn khi tham gia',
          prs: [],
          commits: [
            'a069e1a1f9d5f01d3520cffaf9e552d15970ff9a',
            '110f4aae17df7d362b6320368ddf77f729e24a77',
            'e766123e4985258a1a82c15a408fa14df3413783',
            'd532d5be5ce93df8fa7810bd578fe789cd3e6b47',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-private-assistant-chat',
          title: 'The Private Assistant rebuilt as a minimal chat',
          titleVi: 'Trợ lý riêng được làm lại thành khung trò chuyện tối giản',
          prs: [],
          commits: ['3c78eb72a4e9713fb28dd83237928df212dcd1d5'],
          app: 'meet',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'meet-activities',
      title: 'Activities and whiteboards',
      titleVi: 'Hoạt động và bảng trắng',
      deliverables: [
        {
          id: 'meet-activity-stage',
          title:
            'Polls, timer, quiz and pen board in one resizable activity stage',
          titleVi:
            'Bình chọn, hẹn giờ, câu đố và bảng vẽ trong một khu hoạt động có thể đổi kích thước',
          prs: [],
          commits: [
            'db58df1bc09bc61990744f47cee678c756c3cf9f',
            '74de0f0418f3b1b0f0899a7cf4d07f513437a020',
            '7a4fabbb240793c6a4fd1b72e7921a7bb9c71fd2',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-whiteboards',
          title: 'Persistent whiteboards you can reopen after the call',
          titleVi: 'Bảng trắng được lưu lại, mở lại được sau cuộc gọi',
          prs: [],
          commits: [
            '7eaea244c78042cc0cd41ce85aeda32a78b04877',
            '9e33f9146660edb6703248e46665145e5ec45d75',
            'a1af5d9204e4ed6ab6933df4f22eb23f6aed791f',
            '6499a524622244cf2f4058574650f2340655c492',
            'e081543240ee19831a08c3750bd41274ef30cd8a',
          ],
          app: 'meet',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'meet-coding',
      title: 'Coding rooms',
      deliverables: [
        {
          id: 'meet-blank-ide',
          title: 'Open a blank code editor in a meeting',
          prs: [5821],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-workbench',
          title: 'Compact coding workbench with full-height shared docs',
          prs: [6627],
          app: 'meet',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'meet-speed',
      title: 'Faster Meet',
      deliverables: [
        {
          id: 'meet-first-load',
          title: 'Lighter first load and on-demand page chunks',
          prs: [6624, 7453],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-fewer-roundtrips',
          title: 'Rooms and workspaces open with fewer round trips',
          prs: [7445, 7455],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-edge',
          title: 'Meet on the new edge runtime',
          prs: [6350, 7447],
          app: 'meet',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'meet-classroom',
      title: 'Classroom',
      summary: 'Meet as a classroom for Learn and Teach, built in stages.',
      summaryVi:
        'Meet trở thành lớp học cho Learn và Teach, được xây dựng theo từng giai đoạn.',
      deliverables: [
        {
          // MEET_CLASSROOM_LIMITS_ENABLED is on in apps/meet/void.config.ts.
          id: 'meet-classroom-caps',
          title: 'Class size caps and host admission',
          prs: [8141],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-roles',
          title: 'Teachers and teaching assistants in one room',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-share',
          title: 'Share documents, slides, PDFs and YouTube in class',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-quizzes',
          title: 'Quizzes, assignments and a class timer',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-upskii-presenter',
          title: 'Present an Upskii lesson or quiz inside Meet',
          titleVi:
            'Trình chiếu bài học hoặc bài kiểm tra Upskii ngay trong Meet',
          prs: [],
          commits: [
            '0a9ae7a8e6facb95c13182c2766a06d75544957f',
            'd6745942c2337f3603c6aacaf5c1f54adea91d84',
            '66fd7101b273f2dee8c5fc04b641d1e6b5c85ea1',
          ],
          app: 'meet',
          fallback: 'planned',
        },
        {
          id: 'meet-follow-me',
          title: 'Follow & Summon: the class sees what the presenter shows',
          titleVi:
            'Theo dõi & Triệu tập: cả lớp cùng xem nội dung người trình bày đang mở',
          prs: [],
          commits: [
            '122520dd7b18276fdd1bc8558963a63e12782635',
            '065c048a17d12941ec4de13b19a4595085331d28',
          ],
          app: 'meet',
          fallback: 'in_progress',
        },
        {
          id: 'meet-live-qa',
          title: 'Live Q&A: the class asks and upvotes questions',
          titleVi: 'Hỏi đáp trực tiếp: cả lớp đặt câu hỏi và bình chọn',
          prs: [],
          commits: ['325288632f41971d50273368a61c0750076295cc'],
          app: 'meet',
          fallback: 'in_progress',
        },
        {
          id: 'meet-classroom-points',
          title: 'Plus points for participation',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-ai-levels',
          title: 'Teacher-chosen AI help: off, hints only, or full',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-captions',
          title: 'Live captions and class insights',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-integrity',
          title: 'Integrity controls with a notice to students',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-drawing',
          title: 'Handwriting and drawings to text and LaTeX',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'meet-classroom-notebooks',
          title: 'Class notebooks linked to tasks and calendar',
          prs: [],
          app: null,
          fallback: 'planned',
        },
      ],
    },
  ],
};

import type { Track } from '../../live/status.ts';

export const mobileTrack: Track = {
  id: 'mobile',
  name: 'Mobile',
  summary:
    'The Tuturuuu app catches up with the web: Mail, Chat, Tasks, Calendar and Mira, with an Apple Watch app on the way.',
  summaryVi:
    'Ứng dụng Tuturuuu bắt kịp bản web: Mail, Chat, Tasks, Calendar và Mira; ứng dụng Apple Watch sắp ra mắt.',
  milestones: [
    {
      id: 'mobile-dec-2026',
      title: 'December on mobile',
      titleVi: 'Tháng 12 trên di động',
      deliverables: [
        {
          id: 'mobile-office',
          title: 'Slides and Sheets on mobile',
          titleVi: 'Slides và Sheets trên di động',
          prs: [],
          commits: ['38a85ed8b79ed4050a10664172dd1311c34885f9'],
          app: 'mobile',
          fallback: 'in_progress',
        },
        {
          id: 'mobile-web-navigation',
          title: 'Tablet and desktop navigation that matches the web',
          titleVi: 'Điều hướng trên máy tính bảng và máy tính giống bản web',
          prs: [],
          commits: [
            '4c9dc6b65ce3c87a60d1b431849a2c97aac6c771',
            'dc26e76dfcefc7b8b804c3348460e8a3f822f175',
          ],
          app: 'mobile',
          fallback: 'in_progress',
        },
        {
          id: 'mobile-home-rebuild',
          title: 'A rebuilt Home, sized like the web',
          titleVi: 'Trang chủ làm lại, kích thước đồng bộ với bản web',
          prs: [],
          commits: ['5d44dee88a12bd2973c1cddf817f6c7d85a3ff93'],
          app: 'mobile',
          fallback: 'in_progress',
        },
      ],
    },
    {
      id: 'mobile-web-parity',
      title: 'The app catches up with the web',
      titleVi: 'Ứng dụng bắt kịp phiên bản web',
      deliverables: [
        {
          id: 'mobile-apple-watch',
          title: 'Apple Watch companion app with complications',
          titleVi:
            'Ứng dụng đồng hành trên Apple Watch, có tiện ích trên mặt đồng hồ',
          prs: [],
          commits: [
            '246904172b0f5ca14c9a0eb3f9b1ecab05cd0ec9',
            '9bfa399c695f6598bd86c0ff6886de34d23bd46f',
          ],
          app: 'mobile',
          fallback: 'in_progress',
        },
        {
          id: 'mobile-mail-parity',
          title:
            'Mail with web-style folders, reader, compose and a split view',
          titleVi:
            'Mail có thư mục, trình đọc, soạn thư và chế độ chia đôi như trên web',
          prs: [],
          commits: [
            '817a2c56f464767cd445875fd9a3b6c6d224267d',
            '7c7330e8c77a709fc3145708085a0fb4ac16b8cf',
            'a0cb477bba18c8009cd0aff84536e5a1834aa45f',
            '68bead38d8a4123776a8a1ed905611ba188c1182',
            'a90183c8034da342373ae607a66332f024ae2afa',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-mira-rebuild',
          title: 'Rebuilt Mira home, composer, history and tool steps',
          titleVi:
            'Làm lại trang chủ, khung soạn, lịch sử và các bước công cụ của Mira',
          prs: [],
          commits: [
            '55107939f9692bd12d45240fd6fb839019cd1e44',
            '8212138f926e50fde97a743f36834187478cb113',
            '446ccfa6a1e01e0b8427ee8eece537005f5be7d1',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-chat-parity',
          title: 'Chat typing indicators, read receipts and link previews',
          titleVi: 'Chat có trạng thái đang nhập, đã xem và xem trước liên kết',
          prs: [],
          commits: ['f3e5ca6d4e42896b3000ccd7d5a71d08aed065f6'],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-task-parity',
          title: 'Task comments, links, activity and sharing like on the web',
          titleVi:
            'Bình luận, liên kết, hoạt động và chia sẻ công việc như trên web',
          prs: [],
          commits: ['73fabc2a34a75af42448efd4a97c14a173acb521'],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-recurring-events',
          title: 'Create and edit recurring events, and invite guests',
          titleVi: 'Tạo, sửa sự kiện lặp lại và mời khách',
          prs: [],
          commits: [
            'eedbe67f643aef31ae43bfb1b4accf9fa35aa9fb',
            '5f6e254762bf25fe59fb72841ec2b12c0df0743c',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-inventory-photos',
          title: 'Inventory filters, stock history and product photos',
          titleVi: 'Bộ lọc kho, lịch sử tồn kho và ảnh sản phẩm',
          prs: [],
          commits: [
            '9e5a73bed2e84168bb94e6171bb81153f8f8cc7e',
            'e853dfc27e74d29fab1bc40a40ac7198f2b8f8e7',
            '0dc26ebc8fb3eb1869c4400aacccf3320aba5eb5',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-contacts-attendance',
          title: 'Contact attendance history, group sessions and posts',
          titleVi: 'Lịch sử điểm danh của liên hệ, buổi học nhóm và bài đăng',
          prs: [],
          commits: [
            'c87c8fdbb7d0db1cee63814a1ccff1654c216183',
            '5e378fce77a8a3d063ecdd2b421bdc4fc4140144',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-shell-parity',
          title: 'The web sidebar, workspace switcher and account menu',
          titleVi:
            'Thanh bên, bộ chuyển không gian làm việc và menu tài khoản như trên web',
          prs: [],
          commits: [
            '9c4f6bf4d29ac3943a3412bebcf0c3ea032d67f7',
            '833830798793a1788ba2cd1ca6ec0fe2fc7ded9d',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-home-profile',
          title: 'Home and Profile built from your real data',
          titleVi: 'Trang chủ và Hồ sơ hiển thị từ dữ liệu thật của bạn',
          prs: [],
          commits: ['e65f59c8e3c75e340f6ddbf4331d9faead3cafee'],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mobile-releases',
      title: 'Unified mobile releases',
      titleVi: 'Phát hành di động thống nhất',
      deliverables: [
        {
          id: 'unified-versioning',
          title: 'One version and build number across iOS, Android and desktop',
          titleVi:
            'Một số phiên bản và số bản dựng chung cho iOS, Android và máy tính',
          prs: [],
          commits: ['06cb34185af2adfc869698763a1e2323b6367494'],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-internal-build',
          title: 'The December build in Google Play internal testing',
          titleVi: 'Bản dựng tháng 12 trong thử nghiệm nội bộ Google Play',
          prs: [],
          app: 'mobile',
          fallback: 'in_progress',
        },
        {
          id: 'mobile-tasks-rebuild',
          title: 'Rebuilt My Tasks, Kanban and task details on mobile',
          titleVi:
            'Làm lại My Tasks, Kanban và chi tiết công việc trên di động',
          prs: [],
          commits: [
            '2a3d9d6690bc36da4f21a76a16a418d4c473b29b',
            '5ac0f7ea47b81454303d3efa52fecaf95bb87156',
            'd80690db49c0eb77548d5a2ff8dd98b35e409699',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-finance-rebuild',
          title:
            'Finance on mobile: invoices, reports, debts and recurring payments',
          titleVi:
            'Tài chính trên di động: hóa đơn, báo cáo, khoản nợ và giao dịch định kỳ',
          prs: [],
          commits: [
            'cd3e16f699142b54875b11013dc25d0230d2667d',
            '1ff9e916b9c5f3447edb3815bd5c620dcde497ab',
            'b9ab197676825b1f50a851ddaab97dd200fe034d',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-store-screenshots',
          title:
            'Refreshed store screenshots for iPhone, iPhone Duo, iPad and Mac in light and dark',
          titleVi:
            'Ảnh chụp cửa hàng mới cho iPhone, iPhone Duo, iPad và Mac, cả giao diện sáng và tối',
          prs: [],
          app: 'mobile',
          fallback: 'in_progress',
        },
        {
          id: 'store-1-0',
          title:
            'Tuturuuu 1.0 on the App Store, Mac App Store, Google Play and Microsoft Store',
          titleVi:
            'Tuturuuu 1.0 trên App Store, Mac App Store, Google Play và Microsoft Store',
          prs: [],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mobile-offline',
      title: 'Offline reading',
      deliverables: [
        {
          id: 'offline-status',
          title: 'Offline status indicator',
          prs: [7461],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'offline-home',
          title: 'Home works offline from cached tasks, events and classes',
          prs: [7469],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'offline-notes-docs',
          title: 'Notes and Documents readable offline',
          prs: [7471, 7472],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'offline-habits-timer',
          title: 'Habits and Time tracker readable offline',
          prs: [7466, 7467],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'offline-conflicts',
          title: 'Offline edits keep a local copy if they conflict',
          prs: [],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mobile-design',
      title: 'A refreshed design',
      deliverables: [
        {
          id: 'mobile-tabs',
          title: 'New root tabs: Mira, Inbox and You',
          prs: [6897, 6898],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-home',
          title: 'Home regrouped into Today, Up next and Calendar',
          prs: [6893, 6679],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-appearance',
          title: 'Appearance themes, density, corners and motion',
          prs: [6534, 6889],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-appearance-sync',
          title: 'Appearance synced across your devices',
          prs: [6938],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-sorbet-sign-in',
          title: 'Sorbet sign-in, two-step verification and a one-time welcome',
          titleVi:
            'Đăng nhập, xác minh hai bước theo Sorbet và màn hình chào mừng một lần',
          prs: [],
          commits: [
            'fd4f8948b1524afae92e670c5facbaf3b380c65f',
            '7a092f155e580a45d76bd6a5fdffbf0b76eb2640',
            '1a765531b3ed4940da698d4548dda8be9a1eff90',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-tablet',
          title: 'Tablet list and detail layout',
          prs: [6685],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mobile-tasks',
      title: 'Tasks on the go',
      deliverables: [
        {
          id: 'mobile-task-swipes',
          title: 'Swipe actions and a context menu on task rows',
          prs: [6882, 6937],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-quick-actions',
          title: 'Redesigned quick actions sheet with dates',
          prs: [6974, 7079],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-day-agenda',
          title: 'Board timeline as a day agenda',
          prs: [6981],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-pomodoro',
          title: 'Device Pomodoro and Focus Time on tasks',
          prs: [6900, 6922],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mobile-more',
      title: 'More on mobile',
      deliverables: [
        {
          id: 'mobile-education',
          title: 'Education mode with a Today classes card',
          prs: [6982],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-contacts-reports',
          title:
            'Browse, search and preview Contacts reports and review approvals',
          titleVi:
            'Duyệt, tìm kiếm, xem trước báo cáo Liên hệ và duyệt từng yêu cầu',
          prs: [],
          commits: [
            '63feb3ada7c4daee47f7854b1010e23babd9cc0e',
            '24596a1567c3e44944e0b295935622a05dc18651',
            'b7a5a9b2933af36381c5a626581c49638e5f21d5',
            '9db2915caab660ac6eaa5b537f7bf406aef0aa4e',
          ],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-inventory',
          title: 'Inventory list with barcode scan and search',
          prs: [6976],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mobile-telemetry-consent',
          title: 'Clear choice about sharing usage data',
          prs: [7214],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
  ],
};

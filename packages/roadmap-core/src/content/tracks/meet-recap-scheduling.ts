import type { Milestone } from '../../live/status.ts';

export const meetRecapSchedulingMilestone: Milestone = {
  id: 'meet-recap-scheduling',
  title: 'Scheduling, recaps and room tools',
  titleVi: 'Lên lịch, tóm tắt và công cụ trong phòng',
  deliverables: [
    {
      id: 'meet-schedule-guests',
      title:
        'Invite guests when scheduling a meeting, with shared date, time and duration pickers',
      titleVi:
        'Mời khách khi lên lịch cuộc họp, với bộ chọn ngày, giờ và thời lượng dùng chung',
      prs: [],
      commits: [
        'df4aa2a026f68ebfb61b7fba9418539c49caebe2',
        '03c166cd42872be524e284d4bcbb5ae0185aaa5c',
      ],
      app: 'meet',
      fallback: 'planned',
    },
    {
      id: 'meet-ended-recap',
      title:
        'A recap when the meeting ends, with Mira analysis of polls exported to PDF',
      titleVi:
        'Bản tóm tắt khi cuộc họp kết thúc, kèm phân tích khảo sát của Mira xuất ra PDF',
      prs: [],
      commits: [
        'c4127369bce88dc79c06fef07ba37b72a188c9a1',
        'a2133152ec9347f38f13ec3c9658b04ebdf238e2',
      ],
      app: 'meet',
      fallback: 'planned',
    },
    {
      id: 'meet-poll-archive',
      title: 'Archive polls and browse them by Active, All and Archived',
      titleVi: 'Lưu trữ khảo sát và xem theo Đang mở, Tất cả và Đã lưu trữ',
      prs: [],
      commits: ['9477584e8b7a72c329d721c5ce7b40700c3f6548'],
      app: 'meet',
      fallback: 'planned',
    },
    {
      id: 'meet-flashcard-decks',
      title: 'Manage flashcard decks and cards from the deck picker',
      titleVi: 'Quản lý bộ thẻ ghi nhớ và từng thẻ ngay trong bộ chọn',
      prs: [],
      commits: ['4593556f5f38ce37ab0811bc2a9868660c1a9047'],
      app: 'meet',
      fallback: 'planned',
    },
    {
      id: 'meet-timer-sounds',
      title: 'Room timer sounds and host timer controls',
      titleVi:
        'Âm báo hẹn giờ trong phòng và nút điều khiển hẹn giờ cho chủ phòng',
      prs: [],
      commits: ['f58f2d714c3928f555b96035c1af6b7edfcf1837'],
      app: 'meet',
      fallback: 'planned',
    },
    {
      id: 'meet-chat-files',
      title:
        'Paste or drop files up to 25 MB into room chat, and hide earlier chat from late joiners',
      titleVi:
        'Dán hoặc thả tệp đến 25 MB vào khung chat, và ẩn chat cũ với người vào muộn',
      prs: [],
      commits: [
        '69405ac756c34fc6b74791bc2f0b6d6f86c24c41',
        '2b3110efc1c58cca61810fca1d69107adb10d128',
      ],
      app: 'meet',
      fallback: 'planned',
    },
    {
      id: 'meet-coprogramming-permissions',
      title: 'Co-programming edit and run permissions',
      titleVi: 'Phân quyền chỉnh sửa và chạy mã khi lập trình cùng nhau',
      prs: [],
      commits: ['e8cc268b6001311b94c3f7985ebf1f3990f3cbab'],
      app: 'meet',
      fallback: 'planned',
    },
  ],
};

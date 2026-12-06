import type { Track } from '../../live/status.ts';

export const worldsTrack: Track = {
  id: 'worlds',
  name: 'Worlds',
  summary:
    'Shared virtual spaces for events, classes and teams. Hive and Mind are part of Worlds.',
  summaryVi:
    'Không gian ảo dùng chung cho sự kiện, lớp học và đội nhóm. Hive và Mind nay nằm trong Worlds.',
  milestones: [
    {
      id: 'worlds-first-release',
      title: 'Tuturuuu Worlds',
      titleVi: 'Tuturuuu Worlds',
      deliverables: [
        {
          id: 'worlds-product-page',
          title: 'Worlds product page at tuturuuu.com/worlds',
          titleVi: 'Trang giới thiệu Worlds tại tuturuuu.com/worlds',
          prs: [],
          commits: ['9ed8c65977d738baa4d7c810b07d1fc20410ed57'],
          app: 'web',
          fallback: 'planned',
        },
        {
          id: 'worlds-edufest-hall',
          title: 'A virtual hall for the EduFest 2026 workshop',
          titleVi: 'Hội trường ảo cho hội thảo EduFest 2026',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'worlds-studio',
          title: 'World Studio: build a map from a floor plan or a prompt',
          titleVi: 'World Studio: tạo bản đồ từ sơ đồ mặt bằng hoặc câu mô tả',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'worlds-multiplayer',
          title: 'Meet other people in shared multiplayer rooms',
          titleVi: 'Gặp gỡ mọi người trong phòng nhiều người chơi',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'worlds-hub',
          title: 'The Worlds hub with Mind, Labs and Studio',
          titleVi: 'Trung tâm Worlds gồm Mind, Labs và Studio',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'worlds-one-app',
          title: 'Hive, Mind and Worlds in one app at tuturuuu.com/worlds',
          titleVi:
            'Hive, Mind và Worlds gộp thành một ứng dụng tại tuturuuu.com/worlds',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
      ],
    },
  ],
};

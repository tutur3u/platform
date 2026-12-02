import type { Track } from '../../live/status.ts';

export const officeTrack: Track = {
  id: 'office',
  name: 'Docs, Sheets & Slides',
  summary:
    'Documents, spreadsheets and decks in your workspace, with Mira built in.',
  summaryVi:
    'Tài liệu, bảng tính và trang trình chiếu trong không gian làm việc, tích hợp sẵn Mira.',
  milestones: [
    {
      id: 'office-editors',
      title: 'Office editors in your workspace',
      titleVi: 'Trình soạn thảo văn phòng trong không gian làm việc',
      deliverables: [
        {
          id: 'office-sheets',
          title: 'Sheets: spreadsheets with formulas, and CSV and XLSX export',
          titleVi: 'Sheets: bảng tính có công thức, xuất CSV và XLSX',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'office-slides',
          title: 'Slides: decks from Markdown, with speaker notes',
          titleVi:
            'Slides: bài trình chiếu từ Markdown, kèm ghi chú người trình bày',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'office-shared-items',
          title: 'Sharing, version history and access for every file',
          titleVi: 'Chia sẻ, lịch sử phiên bản và quyền truy cập cho mọi tệp',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'office-mira',
          title: 'Mira suggestions inside Slides and Sheets',
          titleVi: 'Gợi ý của Mira ngay trong Slides và Sheets',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'docs-markdown',
          title: 'Markdown support in Tuturuuu Docs',
          titleVi: 'Hỗ trợ Markdown trong Tuturuuu Docs',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'docs-coediting',
          title: 'Real-time co-editing in Docs',
          titleVi: 'Cùng chỉnh sửa theo thời gian thực trong Docs',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'office-apex',
          title: 'Docs, Sheets and Slides at their own tuturuuu.com paths',
          titleVi: 'Docs, Sheets và Slides có đường dẫn riêng tại tuturuuu.com',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
      ],
    },
  ],
};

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
      // Web's Office API decides which workspaces get Slides and Sheets, so
      // those items also name Web.
      deliverables: [
        {
          id: 'office-sheets',
          title: 'Sheets: spreadsheets with formulas, and CSV and XLSX export',
          titleVi: 'Sheets: bảng tính có công thức, xuất CSV và XLSX',
          prs: [],
          commits: [
            '08aa15b31d8297814919f0c06d30e6f5e1a6949d',
            'cef12f2dd611c2fdbfcc1383be2bbb22ab2382dd',
            'f6afeb5d74db50cec7ff9b85fbda7373333353c6',
            '954681867c6d1d877e5243ae1cb2fbbc8598fa83',
          ],
          app: 'sheets',
          alsoIn: ['web'],
          fallback: 'in_progress',
        },
        {
          id: 'office-slides',
          title: 'Slides: decks from Markdown, with speaker notes',
          titleVi:
            'Slides: bài trình chiếu từ Markdown, kèm ghi chú người trình bày',
          prs: [],
          commits: [
            '1cc0070d8f2b4d768799e873067257f0c50c2749',
            'f6afeb5d74db50cec7ff9b85fbda7373333353c6',
            '954681867c6d1d877e5243ae1cb2fbbc8598fa83',
          ],
          app: 'slides',
          alsoIn: ['web'],
          fallback: 'in_progress',
        },
        {
          id: 'office-shared-items',
          title: 'Shared files with version history',
          titleVi: 'Tệp dùng chung kèm lịch sử phiên bản',
          prs: [],
          commits: ['4dba4ee1743f2af279bac26540a61b0573510fa8'],
          app: 'docs-app',
          alsoIn: ['sheets', 'slides'],
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'office-access-control',
          title: 'Choose who can open each document, sheet and deck',
          titleVi:
            'Chọn ai được mở từng tài liệu, bảng tính và bài trình chiếu',
          prs: [],
          app: null,
          fallback: 'planned',
        },
        {
          id: 'office-sidebar-links',
          title: 'Cleaner links and the same sidebar as the rest of Tuturuuu',
          titleVi:
            'Đường dẫn gọn hơn và thanh bên giống các ứng dụng Tuturuuu khác',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'office-mira',
          title: 'Mira suggestions inside Slides and Sheets',
          titleVi: 'Gợi ý của Mira ngay trong Slides và Sheets',
          prs: [],
          commits: [
            'cfb3b0a9342f2135e35d177eaf338159304f7033',
            '954681867c6d1d877e5243ae1cb2fbbc8598fa83',
          ],
          app: 'slides',
          alsoIn: ['sheets', 'web'],
          fallback: 'in_progress',
        },
        {
          id: 'docs-markdown',
          title: 'Markdown support in Tuturuuu Docs',
          titleVi: 'Hỗ trợ Markdown trong Tuturuuu Docs',
          prs: [],
          commits: [
            '6f962bf050b8c91755b47be2c160af2d670d1480',
            '954681867c6d1d877e5243ae1cb2fbbc8598fa83',
          ],
          app: 'docs-app',
          fallback: 'in_progress',
        },
        {
          id: 'docs-coediting',
          title: 'Real-time co-editing in Docs',
          titleVi: 'Cùng chỉnh sửa theo thời gian thực trong Docs',
          prs: [],
          commits: ['9dd80fe97864017b494e83bc278ba3aec8ad9c2e'],
          app: 'docs-app',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'office-apex',
          title: 'Docs, Sheets and Slides at their own tuturuuu.com paths',
          titleVi: 'Docs, Sheets và Slides có đường dẫn riêng tại tuturuuu.com',
          prs: [],
          commits: ['7fd0dbae7ed3b7e1b69824e806eca8b019797204'],
          app: 'docs-app',
          alsoIn: ['sheets', 'slides'],
          fallback: 'in_progress',
          requires: 'path',
        },
        {
          id: 'office-every-workspace',
          title: 'Docs, Sheets and Slides open to every workspace',
          titleVi: 'Docs, Sheets và Slides mở cho mọi không gian làm việc',
          prs: [],
          commits: [
            '954681867c6d1d877e5243ae1cb2fbbc8598fa83',
            'b1baf801a85f59f2323e405ff56639dd4503035f',
          ],
          // Web decides who may open each item; the apps read it from there.
          app: 'docs-app',
          alsoIn: ['sheets', 'slides', 'web'],
          fallback: 'in_progress',
        },
      ],
    },
  ],
};

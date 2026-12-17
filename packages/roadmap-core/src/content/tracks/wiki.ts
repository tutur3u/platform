import type { Track } from '../../live/status.ts';

export const wikiTrack: Track = {
  id: 'wiki',
  name: 'Wiki',
  summary:
    'A Markdown knowledge base for workspaces, with spaces you can share.',
  summaryVi:
    'Kho kiến thức Markdown cho không gian làm việc, với các không gian có thể chia sẻ.',
  milestones: [
    {
      id: 'wiki-first-release',
      title: 'Tuturuuu Wiki',
      titleVi: 'Tuturuuu Wiki',
      deliverables: [
        {
          id: 'wiki-spaces',
          title: 'Wiki spaces with Markdown pages',
          titleVi: 'Không gian wiki với các trang Markdown',
          prs: [],
          commits: [
            '6f962bf050b8c91755b47be2c160af2d670d1480',
            'd44cf3fe2664b3ba457ffe8666433fdda1dbf7c3',
          ],
          app: 'wiki',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'wiki-comments-backlinks',
          title: 'Page comments, images and backlinks across spaces',
          titleVi:
            'Bình luận trang, hình ảnh và liên kết ngược giữa các không gian',
          prs: [],
          commits: ['2e67bd349154384969c52c1da563208850d3ecf3'],
          app: 'wiki',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'wiki-public-links',
          title: 'Public share links for wiki pages',
          titleVi: 'Liên kết chia sẻ công khai cho trang wiki',
          prs: [],
          commits: ['0b1604976e473af910096f9b94726201b9bdf4c4'],
          app: 'wiki',
          fallback: 'in_progress',
          access: 'selected',
        },
      ],
    },
  ],
};

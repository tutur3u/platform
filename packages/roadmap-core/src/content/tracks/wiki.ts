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
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'wiki-comments-backlinks',
          title: 'Page comments, images and backlinks across spaces',
          titleVi:
            'Bình luận trang, hình ảnh và liên kết ngược giữa các không gian',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
        {
          id: 'wiki-public-links',
          title: 'Public share links for wiki pages',
          titleVi: 'Liên kết chia sẻ công khai cho trang wiki',
          prs: [],
          app: null,
          fallback: 'in_progress',
        },
      ],
    },
  ],
};

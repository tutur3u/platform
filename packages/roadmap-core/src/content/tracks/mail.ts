import type { Track } from '../../live/status.ts';

export const mailTrack: Track = {
  id: 'mail',
  name: 'Mail',
  summary:
    'A tidy inbox for workspace and personal email, with calendar invites built in.',
  summaryVi:
    'Hộp thư gọn gàng cho email công việc và cá nhân, tích hợp sẵn lời mời lịch.',
  milestones: [
    {
      id: 'mail-dec-2026',
      title: 'Mail for teams',
      titleVi: 'Thư cho nhóm',
      deliverables: [
        {
          id: 'mail-shared-mailboxes',
          title: 'Shared mailboxes for a team, with their own members',
          titleVi: 'Hộp thư dùng chung cho nhóm, có thành viên riêng',
          prs: [],
          app: 'mail',
          fallback: 'in_progress',
        },
        {
          id: 'mail-one-switcher',
          title: 'One switcher for all your mailboxes',
          titleVi: 'Một bộ chọn cho mọi hộp thư của bạn',
          prs: [],
          app: 'mail',
          fallback: 'in_progress',
        },
        {
          id: 'mail-message-view',
          title:
            'A redesigned message view: full-height reading and one action bar',
          titleVi:
            'Giao diện đọc thư mới: đọc toàn chiều cao, một thanh thao tác ở cuối',
          prs: [],
          app: 'mail',
          fallback: 'in_progress',
        },
        {
          id: 'mail-spam-filter',
          title: 'A spam filter for incoming mail',
          titleVi: 'Bộ lọc thư rác cho thư đến',
          prs: [],
          app: 'mail',
          fallback: 'in_progress',
        },
      ],
    },
    {
      id: 'mail-personal',
      title: 'Personal email accounts',
      deliverables: [
        {
          id: 'mail-gmail-outlook',
          title: 'Connect Gmail and Outlook as personal email',
          prs: [5997],
          app: 'mail',
          fallback: 'planned',
        },
        {
          id: 'mail-inbound-notify',
          title: 'Get notified when new mail arrives in a managed mailbox',
          prs: [6255],
          app: 'mail',
          fallback: 'planned',
        },
        {
          id: 'mail-source-settings',
          title: 'Mail source moved into Settings',
          prs: [7145],
          app: 'mail',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mail-invites',
      title: 'Calendar invitations in Mail',
      deliverables: [
        {
          id: 'mail-rsvp',
          title: 'RSVP to invitations from your inbox',
          prs: [5668, 5818],
          app: 'mail',
          fallback: 'planned',
        },
        {
          id: 'mail-invite-calendar',
          title: 'Link invitations to Calendar with a preview',
          prs: [5671, 5673],
          app: 'mail',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mail-inbox',
      title: 'A faster, denser inbox',
      deliverables: [
        {
          id: 'mail-inbox-density',
          title: 'Clearer inbox hierarchy and density',
          prs: [7146],
          app: 'mail',
          fallback: 'planned',
        },
        {
          id: 'mail-inbox-speed',
          title: 'Inbox list loads without waiting on setup',
          prs: [7144, 6625],
          app: 'mail',
          fallback: 'planned',
        },
        {
          id: 'mail-theme',
          title: 'Mail follows your theme and keeps emails readable',
          prs: [5948],
          app: 'mail',
          fallback: 'planned',
        },
        {
          id: 'mail-send-drafts',
          title: 'Failed sends return to Drafts with a clear error',
          prs: [],
          app: 'mail',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'mail-mobile',
      title: 'Mail on mobile',
      deliverables: [
        {
          id: 'mail-tablet-preview',
          title: 'Tablet split view with instant mail preview',
          prs: [6685],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mail-mobile-settings',
          title: 'Mail settings that work offline',
          prs: [6655],
          app: 'mobile',
          fallback: 'planned',
        },
        {
          id: 'mail-offline-inbox',
          title: 'Read your inbox list offline',
          prs: [7473],
          app: 'mobile',
          fallback: 'planned',
        },
      ],
    },
  ],
};

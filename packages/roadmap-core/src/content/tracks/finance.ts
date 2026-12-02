import type { Track } from '../../live/status.ts';

export const financeTrack: Track = {
  id: 'finance',
  name: 'Finance',
  summary:
    'Accurate tuition and invoices, plus monthly fee locks with notices and exports.',
  summaryVi:
    'Học phí và hóa đơn chính xác, cùng chốt học phí hằng tháng với thông báo và xuất dữ liệu.',
  milestones: [
    {
      id: 'finance-fee-lock',
      title: 'Monthly fee locks',
      titleVi: 'Chốt học phí hằng tháng',
      summary:
        'Lock monthly fees, send notices and export them (rolling out behind a flag).',
      summaryVi:
        'Chốt học phí hằng tháng, gửi thông báo và xuất dữ liệu (đang triển khai dần cho các không gian làm việc được bật tính năng).',
      deliverables: [
        {
          id: 'fee-lock-month-view',
          title: 'Monthly fee-lock page with filters',
          prs: [],
          app: 'finance',
          fallback: 'in_progress',
        },
        {
          id: 'fee-lock-save-lock',
          title: 'Save, lock and reopen monthly fees, one or many at a time',
          prs: [],
          app: 'finance',
          fallback: 'in_progress',
        },
        {
          id: 'fee-lock-excel',
          title: 'Export fee locks to Excel',
          prs: [],
          app: 'finance',
          fallback: 'in_progress',
        },
        {
          id: 'fee-lock-notices',
          title: 'Fee notice templates with preview',
          prs: [],
          app: 'finance',
          fallback: 'in_progress',
        },
        {
          id: 'fee-lock-invoices',
          title: 'Subscription invoices pre-filled from locked fees',
          prs: [],
          app: 'finance',
          fallback: 'in_progress',
        },
      ],
    },
    {
      id: 'finance-accuracy',
      title: 'More accurate tuition and invoices',
      deliverables: [
        {
          id: 'recurring-sessions-preview',
          title: 'Subscription previews count recurring sessions',
          prs: [5541],
          app: 'finance',
          fallback: 'planned',
        },
        {
          id: 'class-join-dates',
          title: 'Pending tuition respects class join dates',
          prs: [5618],
          app: 'finance',
          fallback: 'planned',
        },
        {
          id: 'projected-invoice-dates',
          title: 'Stable projected invoice dates',
          prs: [6010],
          app: 'finance',
          fallback: 'planned',
        },
        {
          id: 'invoice-templates-dates',
          title: 'Invoice templates keep working with unusual dates',
          prs: [6040],
          app: 'finance',
          fallback: 'planned',
        },
        {
          id: 'attendance-summaries',
          title: 'Steadier attendance calendar summaries',
          prs: [6075],
          app: 'finance',
          fallback: 'planned',
        },
      ],
    },
    {
      id: 'finance-runtime',
      title: 'Faster Finance hosting',
      deliverables: [
        {
          id: 'finance-edge',
          title: 'Finance built for the new edge runtime',
          prs: [6757, 6842, 7621],
          app: 'finance',
          fallback: 'planned',
        },
        {
          id: 'finance-edge-cutover',
          title: 'Switch Finance over to the new runtime',
          prs: [],
          app: 'finance',
          fallback: 'in_progress',
        },
      ],
    },
  ],
};

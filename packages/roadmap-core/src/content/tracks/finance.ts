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
          commits: [
            '2a57548be54fe9a58666bd1c6540add9e2a646b2',
            'f53403a92a9dca661734a5c6027e073754ba6880',
            'c800bedc7156f094473910cdc8088d699574d16d',
          ],
          app: 'finance',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'fee-lock-save-lock',
          title: 'Save, lock and reopen monthly fees, one or many at a time',
          prs: [],
          commits: [
            '2da9f5c3c81eb107c5d13e3a157e791e77d46efb',
            '6b986d129f77b2ea59c259a0ef06d0a42bff5529',
          ],
          app: 'finance',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'fee-lock-excel',
          title: 'Export fee locks to Excel',
          prs: [],
          commits: [
            '620eb251a23fd06b033bc4906e1f3d1f3180bf63',
            '4afcabca775240a96ef85830ab9cce13f1ede142',
          ],
          app: 'finance',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'fee-lock-notices',
          title: 'Fee notice templates with preview',
          prs: [],
          commits: [
            'f144716d16b17cf829dcbd836dd4b9af4def611c',
            '2b5f09eefb20b8187e66e573d47170108426b364',
          ],
          app: 'finance',
          fallback: 'in_progress',
          access: 'selected',
        },
        {
          id: 'fee-lock-invoices',
          title: 'Subscription invoices pre-filled from locked fees',
          prs: [],
          commits: ['7d6a3022739ef535282f548dc9cce77eb0bc63aa'],
          app: 'finance',
          fallback: 'in_progress',
          access: 'selected',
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
          commits: ['ea9746abc243ed2c08d0a176b536c8bca2b3c44a'],
          app: 'finance',
          fallback: 'in_progress',
          requires: 'workers',
        },
      ],
    },
  ],
};

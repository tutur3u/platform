import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MeetPlanSnapshot } from '@tuturuuu/internal-api';
import type { User as PlatformUser } from '@tuturuuu/types/primitives/User';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { NextIntlClientProvider } from 'next-intl';
import { ThemeProvider } from 'next-themes';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/meet/messages/en.json';
import vi from '../../../../apps/meet/messages/vi.json';
import { MeetPlanLiveRoot } from '../../src/components/ui/legacy/meet/planId/meet-plan-live-root';
import './fixture.css';

// ?theme=dark|light, ?ui=sorbet, ?locale=vi, ?state=signed-out|finalized|agenda
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
const state = params.get('state');
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
if (params.get('ui') === 'sorbet')
  document.documentElement.dataset.ui = 'sorbet';

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch: async () => {},
};

const planId = '00000000-0000-4000-8000-000000000289';
const viewerId = 'viewer-fixture';
const dates = [
  '2026-12-07',
  '2026-12-08',
  '2026-12-09',
  '2026-12-10',
  '2026-12-11',
  '2026-12-14',
  '2026-12-15',
  '2026-12-16',
];
const users = [
  { id: viewerId, display_name: 'Ada', is_guest: false, timeblock_count: 3 },
  {
    id: 'guest-binh',
    display_name: 'Binh',
    is_guest: true,
    timeblock_count: 2,
  },
  { id: 'user-chi', display_name: 'Chi', is_guest: false, timeblock_count: 2 },
];
const block = (
  user_id: string,
  date: string,
  start: string,
  end: string,
  tentative = false
) => ({
  plan_id: planId,
  user_id,
  date,
  start_time: `${start}:00+07`,
  end_time: `${end}:00+07`,
  tentative,
  is_guest: user_id.startsWith('guest'),
});
const timeblocks = [
  block(viewerId, '2026-12-07', '09:00', '12:00'),
  block(viewerId, '2026-12-08', '13:00', '16:00'),
  block(viewerId, '2026-12-09', '10:00', '11:30', true),
  block('guest-binh', '2026-12-07', '10:00', '13:00'),
  block('guest-binh', '2026-12-09', '09:00', '12:00'),
  block('user-chi', '2026-12-07', '10:30', '12:00'),
  block('user-chi', '2026-12-10', '14:00', '17:00'),
];

const snapshot: MeetPlanSnapshot = {
  plan: {
    id: planId,
    name: 'Quarterly planning',
    description:
      state === 'agenda' ? undefined : 'Agree the quarter roadmap and owners.',
    creator_id: viewerId,
    created_at: '2026-12-01T03:00:00.000Z',
    start_time: '09:00:00+07',
    end_time: '17:00:00+07',
    timezone: 'Asia/Ho_Chi_Minh',
    duration_minutes: 60,
    dates,
    is_confirmed: state === 'finalized',
    agenda_content:
      state === 'agenda'
        ? {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Roadmap review, then owners.' },
                ],
              },
            ],
          }
        : undefined,
  },
  users,
  timeblocks,
  finalizedTimeframes: [],
  polls: { polls: [], userVotes: [], guestVotes: [] },
  viewer: { id: viewerId, isCreator: state !== 'signed-out' },
  revision: 'fixture',
};

const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) =>
  String(input).includes('/api/v1/meet/plans/')
    ? Promise.resolve(
        new Response(JSON.stringify(snapshot), {
          headers: { 'Content-Type': 'application/json' },
        })
      )
    : nativeFetch(input, init);

const platformUser =
  state === 'signed-out'
    ? null
    : ({
        id: viewerId,
        display_name: 'Ada',
        email: 'ada@example.com',
        is_guest: false,
      } as unknown as PlatformUser);

createRoot(document.getElementById('root') as HTMLElement).render(
  <ThemeProvider attribute="class" forcedTheme={theme}>
    <QueryClientProvider client={new QueryClient()}>
      <AppRouterContext.Provider value={router as never}>
        <NextIntlClientProvider
          locale={locale}
          timeZone="Asia/Ho_Chi_Minh"
          messages={locale === 'vi' ? (vi as never) : (en as never)}
        >
          <MeetPlanLiveRoot
            platformUser={platformUser}
            baseUrl="https://tuturuuu.com/meet"
            initialSnapshot={snapshot}
          />
        </NextIntlClientProvider>
      </AppRouterContext.Provider>
    </QueryClientProvider>
  </ThemeProvider>
);

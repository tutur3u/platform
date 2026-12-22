import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TulearnReportSummary } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import viMessages from '../../../messages/vi.json';
import { ReportsPage } from './reports-page';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({ listTulearnReports: mocks.list }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('gsap', () => ({ default: { registerPlugin: vi.fn() } }));
vi.mock('@gsap/react', () => ({ useGSAP: vi.fn() }));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const report: TulearnReportSummary = {
  id: 'report',
  title: 'October progress',
  content: 'Solves linear equations with confidence.',
  feedback: null,
  score: null,
  created_at: '2026-10-31T00:00:00.000Z',
  ai_assisted: false,
  course: null,
};

const languages = [
  {
    locale: 'en',
    messages: en,
    note: 'Drafted with AI.',
  },
  {
    locale: 'vi',
    messages: viMessages,
    note: 'Được soạn với sự hỗ trợ của AI.',
  },
];

function mount(
  { locale, messages }: (typeof languages)[number],
  aiAssisted: boolean
) {
  mocks.list.mockResolvedValue({
    reports: [{ ...report, ai_assisted: aiAssisted }],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        timeZone="UTC"
      >
        <ReportsPage wsId="center" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it.each(languages)(
  'says when AI helped write a report ($locale)',
  async (language) => {
    mount(language, true);
    expect(await screen.findByText(report.title)).toBeTruthy();
    expect(screen.getAllByText(language.note)).toHaveLength(1);
  }
);

it.each(languages)(
  'shows no AI note on a manual report ($locale)',
  async (language) => {
    mount(language, false);
    expect(await screen.findByText(report.title)).toBeTruthy();
    expect(screen.queryByText(language.note)).toBeNull();
  }
);

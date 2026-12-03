// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import en from '../../../../../../../../apps/meet/messages/en.json';
import vi from '../../../../../../../../apps/meet/messages/vi.json';
import { AssessmentAnalysisReport } from './assessment-analysis-report';

afterEach(cleanup);

const analysis = (withheld: 'none' | '<5' | '5-9' | '10+') => ({
  summary: 'Most answered well.',
  items: [],
  misconceptions: [],
  followUps: [],
  answered: '10+' as const,
  withheld,
});

it.each([
  ['<5', 'Fewer than 5 answers were left out'],
  ['5-9', '5 to 9 answers were left out'],
  ['10+', '10 or more answers were left out'],
] as const)('reports left-out answers only as the %s band', (band, text) => {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <AssessmentAnalysisReport analysis={analysis(band)} items={[]} />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(new RegExp(`^${text} because`))).toBeTruthy();
});

it('reports the band in Vietnamese too', () => {
  render(
    <NextIntlClientProvider locale="vi" messages={vi}>
      <AssessmentAnalysisReport analysis={analysis('5-9')} items={[]} />
    </NextIntlClientProvider>
  );
  expect(
    screen.getByText(/^Từ 5 đến 9 câu trả lời không được đưa vào/)
  ).toBeTruthy();
});

it.each([
  ['en', en, /were left out because/],
  ['vi', vi, /không được đưa vào vì/],
] as const)(
  'hides the exclusion notice in %s when every answer was included',
  (locale, messages, notice) => {
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <AssessmentAnalysisReport analysis={analysis('none')} items={[]} />
      </NextIntlClientProvider>
    );
    expect(screen.getByText('Most answered well.')).toBeTruthy();
    expect(screen.queryByText(notice)).toBeNull();
    expect(screen.queryByText(/undefined/)).toBeNull();
  }
);

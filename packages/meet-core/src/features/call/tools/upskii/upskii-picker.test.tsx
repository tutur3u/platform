// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { UpskiiContentItem } from '@tuturuuu/internal-api/upskii-content';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../../apps/meet/messages/vi.json';
import { UpskiiPicker } from './upskii-picker';

const listUpskiiContent = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/upskii-content', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listUpskiiContent,
}));

const entry = (
  id: string,
  title: string,
  kind: UpskiiContentItem['kind'],
  extra: Record<string, unknown> = {}
) => ({
  id,
  title,
  kind,
  url: `https://app.upskii.com/x/${id}`,
  updatedAt: null,
  classId: kind === 'class' ? null : 'c1',
  ...extra,
});

const classes = [
  entry('c1', 'Engineering Computing 1', 'class', { progress: 40 }),
  entry('c2', 'Toán học lớp 9A', 'class', { subject: 'Math', grade: '9' }),
  entry('p1', 'Không gian riêng', 'class'),
];

function renderPicker(locale: 'en' | 'vi' = 'en') {
  const onPresent = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? enMessages : viMessages}
        onError={(error) => {
          throw error;
        }}
      >
        <UpskiiPicker busy={false} onPresent={onPresent} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { onPresent };
}

beforeEach(() => {
  listUpskiiContent
    .mockReset()
    .mockImplementation(async ({ kind }: { kind: string }) => ({
      items:
        kind === 'classes'
          ? classes
          : kind === 'lessons'
            ? [
                entry('l1', 'Problem solving', 'lesson', {
                  module: { id: 'm1', title: 'Chapter 1' },
                  published: true,
                }),
                entry('l2', 'Edge cases', 'lesson'),
              ]
            : [],
      nextCursor: null,
    }));
});
afterEach(cleanup);

it('shows classes as cards with the personal space in its own section', async () => {
  renderPicker('vi');
  const classSection = await screen.findByRole('region', { name: 'Lớp học' });
  const personal = screen.getByRole('region', { name: 'Không gian riêng' });
  expect(within(classSection).getAllByRole('button')).toHaveLength(2);
  expect(
    within(personal).getByRole('button', { name: 'Không gian riêng' })
  ).toBeTruthy();
  expect(
    within(classSection).queryByRole('button', { name: 'Không gian riêng' })
  ).toBeNull();
  const math = within(classSection).getByRole('button', {
    name: 'Toán học lớp 9A',
  });
  expect(math.getAttribute('aria-describedby')).toBeTruthy();
  expect(within(math).getByText('Math · Lớp 9')).toBeTruthy();
  expect(
    within(classSection).getByText('Hoàn thành 40%', { exact: false })
  ).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: 'Danh sách' }));
  expect(
    screen.getByRole('radio', { name: 'Danh sách' }).getAttribute('data-state')
  ).toBe('on');
});

it('drills into a class, groups lessons by chapter, and comes back', async () => {
  const { onPresent } = renderPicker();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Engineering Computing 1' })
  );
  const crumbs = screen.getByRole('navigation', { name: 'Upskii location' });
  expect(within(crumbs).getByText('Engineering Computing 1')).toBeTruthy();
  expect(await screen.findByRole('region', { name: 'Chapter 1' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Other' })).toBeTruthy();
  expect(screen.getByText('Published')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Problem solving' }));
  expect(onPresent).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'lesson',
      id: 'l1',
      classTitle: 'Engineering Computing 1',
    })
  );

  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Assessments' }));
  expect(await screen.findByText('No assessments in this class')).toBeTruthy();

  fireEvent.click(within(crumbs).getByRole('button', { name: 'All classes' }));
  expect(await screen.findByRole('region', { name: 'Classes' })).toBeTruthy();
});

it('shows card skeletons while classes load and an empty state after', async () => {
  let resolve: (page: unknown) => void = () => undefined;
  listUpskiiContent.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  renderPicker();
  expect(screen.getByRole('status').textContent).toBe('Loading Upskii…');
  resolve({ items: [], nextCursor: null });
  expect(await screen.findByText('No Upskii classes yet')).toBeTruthy();
});

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  digest1,
  digest2,
  familyRow,
  invoiceId,
  metricId,
  mocks,
  previewItem,
  previewPath,
  readyToPublish,
  renderClient,
} from './parent-portal-client.fixtures';

vi.mock('@/lib/education-extras', () => ({
  CONTACTS_EDUCATION_EXTRAS: true,
}));

const heading = {
  className: 'English A2',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
};
const october = { periodStart: '2026-10-01', periodEnd: '2026-10-31' };
const preview = {
  ...heading,
  saved: false,
  digest: digest2,
  reports: [
    { ...heading, ...october, id: digest1, score: '8.5' },
    { ...heading, ...october, className: 'Other', id: digest2, score: '2' },
  ],
  records: {
    ...heading,
    attendance: { present: 1, late: 0, absent: 0 },
    lessons: [
      {
        date: '2026-11-03',
        title: 'Unit 5: Travel',
        summary: 'Past simple',
        status: 'PRESENT',
        feedback: 'Speaks up more often.',
        homework: [
          {
            title: 'Workbook page 12',
            description: 'Exercises 1 to 4',
            completed: true,
            score: '8',
            maxScore: '10',
          },
          {
            title: 'Reading aloud',
            description: null,
            completed: false,
            score: '7',
            maxScore: null,
          },
        ],
        homeworkCompleted: true,
      },
    ],
    marks: [
      {
        kind: 'mark',
        name: 'Speaking',
        value: '7.5',
        unit: '/10',
        date: '2026-11-20',
        feedback: null,
        commentNotShared: true,
      },
    ],
  },
};

async function openReport() {
  renderClient();
  fireEvent.click(await screen.findByRole('button', { name: 'open' }));
  return screen.findByRole('checkbox');
}

const publishButton = () =>
  screen.getByRole('button', { name: /^publish_selected/ });

const publishedItems = () => {
  const call = mocks.json.mock.calls.find(
    ([path]) => path === `${previewPath}/publish`
  );
  return call && JSON.parse(call[1].body).items;
};

describe('parent portal class records', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.json.mockReset();
    mocks.records.mockReset().mockResolvedValue(preview);
    mocks.json.mockImplementation(async (path: string) => {
      if (path === `${previewPath}/publish`) return { published: 1 };
      if (path === previewPath) return { items: [previewItem()] };
      return { families: [familyRow()] };
    });
  });

  it('shows the records of a ticked report and publishes exactly those', async () => {
    fireEvent.click(await openReport());
    expect(await screen.findByText('Unit 5: Travel')).toBeTruthy();
    for (const text of [
      'Past simple',
      'Speaks up more often.',
      'Workbook page 12',
      'Exercises 1 to 4',
      'records.done · 8/10',
      // A mark without a highest mark is still a mark.
      'records.not_done · 7',
      'records.comment_not_shared',
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(
      screen.getByText(/records.homework_done:{"done":1,"total":2}/)
    ).toBeTruthy();
    // Compared with this class only, as the parent app does.
    expect(
      screen.getByText(/records.score_up:{"by":"0.5","month":"th\S+ 10"}/)
    ).toBeTruthy();
    expect(screen.getByText('records.score_trend')).toBeTruthy();
    expect(mocks.records).toHaveBeenCalledWith(
      `${previewPath}/reports/${metricId}`
    );
    fireEvent.click(publishButton());
    await waitFor(() =>
      expect(publishedItems()).toEqual([
        {
          kind: 'report',
          id: metricId,
          digest: digest1,
          recordsDigest: digest2,
        },
      ])
    );
  });

  it('says which parts this staff member cannot see', async () => {
    mocks.records.mockResolvedValue({
      ...preview,
      records: {
        ...preview.records,
        attendance: null,
        lessons: [],
        marks: null,
      },
    });
    mocks.json.mockImplementation(async (path: string) =>
      path === previewPath
        ? {
            items: [previewItem()],
            canViewScores: false,
            canViewPosts: false,
            canViewAttendance: false,
          }
        : { families: [familyRow()] }
    );
    fireEvent.click(await openReport());
    expect(
      await screen.findByText(
        'records.attendance_hidden records.posts_hidden records.marks_hidden'
      )
    ).toBeTruthy();
  });

  it('waits for the records before allowing a publish', async () => {
    mocks.records.mockReturnValue(new Promise(() => {}));
    fireEvent.click(await openReport());
    expect(
      await screen.findByRole('status', { name: 'records.loading' })
    ).toBeTruthy();
    expect((publishButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so when records fail, then publishes the report without them', async () => {
    mocks.records.mockRejectedValue(new Error('synthetic'));
    fireEvent.click(await openReport());
    expect(await screen.findByText('records.failed')).toBeTruthy();
    fireEvent.click(publishButton());
    await waitFor(() =>
      expect(publishedItems()).toEqual([
        { kind: 'report', id: metricId, digest: digest1 },
      ])
    );
  });

  it('shares an invoice again only with the details staff can see', async () => {
    const shared = {
      kind: 'invoice',
      amount: '100',
      paid_amount: '0',
      currency: 'VND',
      release_id: digest1,
      release_state: 'published',
    };
    mocks.json.mockImplementation(async (path: string) => {
      if (path === `${previewPath}/publish`) return { published: 1 };
      if (path !== previewPath) return { families: [familyRow()] };
      return {
        items: [
          previewItem({ ...shared, shared_details: 'current' }),
          previewItem({
            ...shared,
            source_id: invoiceId,
            shared_details: 'edited',
          }),
        ],
      };
    });
    mocks.invoice.mockRejectedValueOnce(new Error('synthetic'));
    renderClient();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    const [current, edited] = await screen.findAllByRole('checkbox');
    expect((current as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('invoice.edited')).toBeTruthy();
    fireEvent.click(edited!);
    expect(await screen.findByText('invoice.failed')).toBeTruthy();
    expect((publishButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'records.retry' }));
    fireEvent.click(await readyToPublish(1));
    await waitFor(() =>
      expect(publishedItems()).toEqual([
        {
          kind: 'invoice',
          id: invoiceId,
          digest: digest1,
          detailsDigest: '3'.repeat(64),
        },
      ])
    );
  });
});

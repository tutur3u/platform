import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  digest1,
  digest2,
  familyRow,
  metricId,
  mocks,
  previewItem,
  previewPath,
  renderClient,
} from './parent-portal-client.fixtures';

const preview = {
  saved: false,
  digest: digest2,
  records: {
    className: 'English A2',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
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
            description: null,
            completed: true,
            score: '8',
            maxScore: '10',
          },
        ],
        homeworkCompleted: true,
      },
    ],
    marks: null,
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
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByText('records.marks_hidden')).toBeTruthy();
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
});

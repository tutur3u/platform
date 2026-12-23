/**
 * @vitest-environment jsdom
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TaskProgressMetric } from '@tuturuuu/tasks-api';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuickLogProgressDialog } from './task-progress-quick-log-dialog';
import type { Translate } from './task-progress-shared';

const metrics = [
  { id: 'metric-1', name: 'Words', unit_kind: 'words', unit_label: 'words' },
] as TaskProgressMetric[];
const t = ((key: string) => key) as unknown as Translate;

function dialog(client: QueryClient, open: boolean) {
  return (
    <QueryClientProvider client={client}>
      <QuickLogProgressDialog
        metrics={metrics}
        onLogged={vi.fn()}
        onOpenChange={vi.fn()}
        open={open}
        t={t}
        wsId="ws-1"
      />
    </QueryClientProvider>
  );
}

const dateField = () =>
  screen.getByLabelText<HTMLInputElement>('quicklog.date');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('QuickLogProgressDialog', () => {
  it('starts on the local day of each opening and allows it', () => {
    vi.stubEnv('TZ', 'Asia/Ho_Chi_Minh');
    // 23:00 on 22 December in Vietnam.
    vi.useFakeTimers({
      now: new Date('2026-12-22T16:00:00.000Z'),
      toFake: ['Date'],
    });
    const client = new QueryClient();
    const { rerender } = render(dialog(client, true));
    expect(dateField().value).toBe('2026-12-22');
    expect(dateField().max).toBe('2026-12-22');

    fireEvent.change(dateField(), { target: { value: '2026-12-20' } });
    expect(dateField().value).toBe('2026-12-20');
    rerender(dialog(client, false));

    // 06:00 on 23 December in Vietnam, still 22 December in UTC.
    vi.setSystemTime(new Date('2026-12-22T23:00:00.000Z'));
    rerender(dialog(client, true));
    expect(dateField().value).toBe('2026-12-23');
    expect(dateField().max).toBe('2026-12-23');
  });
});

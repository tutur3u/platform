import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getColumns, type TaskHistoryLogEntry } from './columns';
import LogsTimeline from './logs-timeline';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const t = (key: string, options?: { defaultValue?: string }) =>
  options?.defaultValue ?? key;

function changedDate(field: 'start_date' | 'end_date'): TaskHistoryLogEntry {
  return {
    id: field,
    task_id: 'task-1',
    task_name: 'Task',
    changed_by: 'user-1',
    changed_at: '2026-12-01T12:00:00',
    change_type: 'field_updated',
    field_name: field,
    old_value: '2026-12-05T12:00:00',
    new_value: '2026-12-16T12:00:00',
    metadata: {},
    user: { id: 'user-1', name: 'User' },
  };
}

function renderCells(locale: string, entry: TaskHistoryLogEntry) {
  const columns = getColumns({ wsId: 'ws-1', locale, t });
  return render(
    <>
      {columns.map((column, index) => (
        <div key={index}>
          {typeof column.cell === 'function'
            ? column.cell({ row: { original: entry } } as never)
            : null}
        </div>
      ))}
    </>
  );
}

describe.each(['start_date', 'end_date'] as const)('%s changes', (field) => {
  it.each([
    ['en', 'December 5th, 2026', 'December 16th, 2026'],
    ['vi', 'ngày 5 tháng 12 năm 2026', 'ngày 16 tháng 12 năm 2026'],
  ])('are written in %s in the table', (locale, before, after) => {
    renderCells(locale, changedDate(field));

    expect(screen.getByText(before)).toBeInTheDocument();
    expect(screen.getByText(after)).toBeInTheDocument();
  });

  it.each([
    ['en', 'Dec 5, 2026', 'Dec 16, 2026'],
    ['vi', '5 thg 12 năm 2026', '16 thg 12 năm 2026'],
  ])('are written in %s in the timeline', (locale, before, after) => {
    render(
      <LogsTimeline
        entries={[changedDate(field)]}
        locale={locale}
        t={t}
        wsId="ws-1"
      />
    );

    expect(screen.getByText(before)).toBeInTheDocument();
    expect(screen.getByText(after)).toBeInTheDocument();
  });
});

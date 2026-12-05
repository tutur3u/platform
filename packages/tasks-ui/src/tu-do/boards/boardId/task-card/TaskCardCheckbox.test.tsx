import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import type { Task } from '@tuturuuu/types/primitives/Task';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TaskCardCheckbox } from './TaskCardCheckbox';

vi.mock('@tuturuuu/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <span data-testid="tooltip-content">{children}</span>
  ),
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const task: Task = {
  assignees: [],
  created_at: '2026-07-14T00:00:00.000Z',
  display_number: 1,
  end_date: null,
  id: 'task-1',
  labels: [],
  list_id: 'list-1',
  name: 'Rounded completion',
  priority: 'normal',
  sort_key: 1000,
  start_date: undefined,
};

const taskList: TaskList = {
  archived: false,
  board_id: 'board-1',
  color: 'GREEN',
  created_at: '2026-07-14T00:00:00.000Z',
  creator_id: 'user-1',
  deleted: false,
  id: 'list-1',
  name: 'Active',
  position: 0,
  status: 'active',
};

describe('TaskCardCheckbox', () => {
  it('renders the completion control as a circle', () => {
    render(
      <TaskCardCheckbox
        nowMs={null}
        task={task}
        taskList={taskList}
        isLoading={false}
        onToggle={vi.fn()}
        tooltipLabel="Mark as Done"
      />
    );

    expect(screen.getByRole('checkbox', { name: 'Mark as Done' })).toHaveClass(
      'rounded-full'
    );
    expect(screen.getByTestId('tooltip-content')).toHaveTextContent(
      'Mark as Done'
    );
  });

  it('uses personal list status for an external task with a completed source', () => {
    render(
      <TaskCardCheckbox
        nowMs={null}
        task={{
          ...task,
          closed_at: '2026-08-13T00:00:00.000Z',
          is_personal_external: true,
          personal_board_id: 'board-1',
          personal_list_id: taskList.id,
          source_board_id: 'source-board',
          source_list_id: 'source-done',
          source_list_status: 'done',
        }}
        taskList={taskList}
        isLoading={false}
        onToggle={vi.fn()}
        tooltipLabel="Mark as Done"
      />
    );

    expect(
      screen.getByRole('checkbox', { name: 'Mark as Done' })
    ).not.toBeChecked();
  });

  it('uses current list status when an internal task has stale completion metadata', () => {
    render(
      <TaskCardCheckbox
        nowMs={null}
        task={{
          ...task,
          closed_at: '2026-08-13T00:00:00.000Z',
          completed_at: '2026-08-13T00:00:00.000Z',
        }}
        taskList={taskList}
        isLoading={false}
        onToggle={vi.fn()}
        tooltipLabel="Mark as Done"
      />
    );

    expect(
      screen.getByRole('checkbox', { name: 'Mark as Done' })
    ).not.toBeChecked();
  });

  it('renders unchecked when the task is in a review list', () => {
    render(
      <TaskCardCheckbox
        nowMs={null}
        task={task}
        taskList={{ ...taskList, status: 'review' }}
        isLoading={false}
        onToggle={vi.fn()}
        tooltipLabel="Mark as Done"
      />
    );

    expect(
      screen.getByRole('checkbox', { name: 'Mark as Done' })
    ).not.toBeChecked();
  });

  it('renders checked when the task is actually in a terminal list', () => {
    render(
      <TaskCardCheckbox
        nowMs={null}
        task={task}
        taskList={{ ...taskList, status: 'done' }}
        isLoading={false}
        onToggle={vi.fn()}
        tooltipLabel="Mark as Done"
      />
    );

    expect(
      screen.getByRole('checkbox', { name: 'Mark as Done' })
    ).toBeChecked();
  });
});

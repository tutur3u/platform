import '@testing-library/jest-dom';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import { describe, expect, it, vi } from 'vitest';
import { TaskListPicker } from './task-list-picker';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => {
    const map: Record<string, string> = {
      'common.list_name_to_do': 'To Do',
      'common.list_name_in_progress': 'In Progress',
      'common.list_name_review': 'Review',
      'common.list_name_done': 'Done',
      'common.list_name_closed': 'Closed',
      'common.documents': 'Documents',
      'common.search': 'Search',
      'ws-task-boards.layout_settings.add_new_list': 'Add New List',
      'ws-task-boards.dialog.no_lists_found': 'No lists found',
      'ws-task-boards.select_or_create_list': 'Select or create a list',
      'ws-task-boards.dialog.field.list': 'List',
    };
    return map[key] ?? key;
  },
}));

const lists = [
  { id: 'todo', name: 'To Do', status: 'not_started', position: 0 },
  { id: 'doing', name: 'In Progress', status: 'active', position: 1 },
  { id: 'qa', name: 'QA', status: 'review', position: 2, color: 'ORANGE' },
  { id: 'design', name: 'Design review', status: 'review', position: 3 },
  { id: 'done', name: 'Done', status: 'done', position: 4 },
] as TaskList[];

function renderPicker(props: Partial<Parameters<typeof TaskListPicker>[0]>) {
  const onSelectList = vi.fn();
  render(
    <TaskListPicker
      availableLists={lists}
      selectedListId="doing"
      onSelectList={onSelectList}
      {...props}
    />
  );
  return { onSelectList };
}

describe('TaskListPicker', () => {
  it('shows a status with one list as a single row, without a repeated header', () => {
    renderPicker({});

    // One "To Do" (the row) and one "Done": no group header repeats them.
    expect(screen.getAllByText('To Do')).toHaveLength(1);
    expect(screen.getAllByText('Done')).toHaveLength(1);
    expect(
      screen.getByText('To Do').closest('[data-task-list-picker-block]')
    ).toHaveAttribute('data-task-list-picker-block', 'rows');

    // A status with several lists keeps its header above its lists.
    const reviewGroup = screen
      .getByText('QA')
      .closest('[data-task-list-picker-block]') as HTMLElement;
    expect(reviewGroup).toHaveAttribute('data-task-list-picker-block', 'group');
    expect(within(reviewGroup).getByText('Review')).toBeInTheDocument();
    expect(within(reviewGroup).getByText('Design review')).toBeInTheDocument();
  });

  it('marks the current list and selects another on click', () => {
    const { onSelectList } = renderPicker({});

    const current = screen
      .getByText('In Progress')
      .closest('[data-task-list-id]') as HTMLElement;
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(
      screen.getByText('QA').closest('[data-task-list-id]')
    ).not.toHaveAttribute('aria-current');

    fireEvent.click(screen.getByText('QA'));
    expect(onSelectList).toHaveBeenCalledWith('qa');
  });

  it('shows a custom list color dot and hides "Add new list" without a create handler', () => {
    renderPicker({});

    const qaRow = screen
      .getByText('QA')
      .closest('[data-task-list-id]') as HTMLElement;
    expect(
      qaRow.querySelector('[data-list-color="ORANGE"]')
    ).toBeInTheDocument();
    expect(screen.queryByText('Add New List')).not.toBeInTheDocument();
  });

  it('filters by search and selects the first match with Enter', async () => {
    const { onSelectList } = renderPicker({
      onRequestOpenCreateDialog: vi.fn(),
    });

    const search = screen.getByPlaceholderText('Search...');
    fireEvent.change(search, { target: { value: 'design' } });
    expect(screen.queryByText('QA')).not.toBeInTheDocument();
    expect(screen.getByText('Design review')).toBeInTheDocument();
    expect(screen.getByText('Add New List')).toBeInTheDocument();

    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(onSelectList).toHaveBeenCalledWith('design'));
  });
});

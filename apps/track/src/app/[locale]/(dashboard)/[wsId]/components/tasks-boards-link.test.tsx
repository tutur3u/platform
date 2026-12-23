import { cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TasksBoardsLink } from './tasks-boards-link';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_TASKS_APP_URL', 'https://tasks.tuturuuu.com');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const address = () =>
  screen.getByRole('link', { name: 'View boards' }).getAttribute('href');

it.each(['0f0e0d0c-0000-4000-8000-000000000001', 'personal'])(
  'opens the boards of workspace %s in the Tasks app',
  (wsId) => {
    render(<TasksBoardsLink wsId={wsId}>View boards</TasksBoardsLink>);

    expect(address()).toBe(`https://tasks.tuturuuu.com/${wsId}/boards`);
  }
);

it('uses the Tasks path on the main site once Tasks is mounted there', () => {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks');
  render(<TasksBoardsLink wsId="personal">View boards</TasksBoardsLink>);

  expect(address()).toBe('https://tuturuuu.com/tasks/personal/boards');
});

it('opens the Tasks app after the page was rendered on the server', () => {
  const link = <TasksBoardsLink wsId="personal">View boards</TasksBoardsLink>;
  const container = document.createElement('div');
  container.innerHTML = renderToString(link);
  document.body.append(container);

  render(link, { container, hydrate: true });

  expect(address()).toBe('https://tasks.tuturuuu.com/personal/boards');
  container.remove();
});

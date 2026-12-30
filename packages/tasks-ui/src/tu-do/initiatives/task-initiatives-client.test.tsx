import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskInitiativesClient } from './task-initiatives-client';
import type { TaskInitiative } from './types';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const initiative: TaskInitiative = {
  created_at: '2026-12-01T00:00:00.000Z',
  creator: null,
  description: null,
  id: 'initiative-1',
  linkedProjects: [{ id: 'project-1', name: 'Website', status: 'active' }],
  name: 'Growth',
  projectsCount: 1,
  status: 'active',
};

function show(initiatives: TaskInitiative[], canManage?: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TaskInitiativesClient
        canManage={canManage}
        initialInitiatives={initiatives}
        wsId="ws-1"
      />
    </QueryClientProvider>
  );
}

afterEach(cleanup);

describe('TaskInitiativesClient', () => {
  it('shows the actions to people who can manage projects', () => {
    show([initiative], true);

    expect(
      screen.getByRole('button', { name: 'New Initiative' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Manage Projects' })
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('only shows the initiatives to everyone else', () => {
    show([initiative]);

    expect(screen.getByText('Growth')).toBeInTheDocument();
    expect(screen.getByText('Website')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('offers to create the first initiative only with the permission', () => {
    show([]);
    expect(screen.getByText('No initiatives yet')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    cleanup();

    show([], true);
    expect(
      screen.getByRole('button', { name: 'Create Initiative' })
    ).toBeInTheDocument();
  });
});

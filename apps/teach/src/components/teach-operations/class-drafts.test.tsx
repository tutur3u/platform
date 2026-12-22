import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OperationsPageClient } from './operations-page-client';

const api = vi.hoisted(() => ({
  createWorkspaceCourseIndicator: vi.fn(),
  createWorkspaceCoursePost: vi.fn(),
  listWorkspaceCourseIndicators: vi.fn(),
  listWorkspaceCourseMembers: vi.fn(),
  listWorkspaceCoursePosts: vi.fn(),
  listWorkspaceCourses: vi.fn(),
  updateWorkspaceCourseIndicators: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));
vi.mock('@/constants/common', () => ({ LEARN_APP_URL: 'https://learn.test' }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('./attendance-panel', () => ({ AttendancePanel: () => null }));
vi.mock('./reports-panel', () => ({ ReportsPanel: () => null }));

const SAVE_ERROR = 'common.error_saving_content';
const POST_TITLE = 'teachOperations.postTitle';
const POST_CONTENT = 'teachOperations.postContent';
const METRIC_NAME = 'teachOperations.metricName';
const METRIC_UNIT = 'teachOperations.metricUnit';

beforeEach(() => {
  api.listWorkspaceCourses.mockResolvedValue({
    data: [
      { id: 'class-a', name: 'Class A' },
      { id: 'class-b', name: 'Class B' },
    ],
  });
  api.listWorkspaceCoursePosts.mockResolvedValue({ data: [] });
  // The same learner and metric in both classes, so a leaked mark would show.
  api.listWorkspaceCourseMembers.mockResolvedValue({
    data: [{ full_name: 'Learner', id: 'learner' }],
  });
  api.listWorkspaceCourseIndicators.mockResolvedValue({
    indicators: [{ id: 'homework', name: 'Homework' }],
    values: [],
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function openClassA(mode: 'assignments' | 'metrics') {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <OperationsPageClient mode={mode} wsId="center" />
    </QueryClientProvider>
  );
}

const switchToClassB = async () => {
  fireEvent.change(screen.getByRole('combobox'), {
    target: { value: 'class-b' },
  });
  await waitFor(() =>
    expect(screen.getByRole('combobox')).toHaveProperty('value', 'class-b')
  );
};
const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const valueOf = (placeholder: string) =>
  screen.getByPlaceholderText<HTMLInputElement>(placeholder).value;
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: `teachOperations.${name}`,
  });
const markField = () => screen.findByRole<HTMLInputElement>('spinbutton');

describe('drafts when the class changes', () => {
  it('empties the post fields', async () => {
    openClassA('assignments');
    type(await screen.findByPlaceholderText(POST_TITLE), 'For class A');
    type(screen.getByPlaceholderText(POST_CONTENT), 'Read page 4');

    await switchToClassB();

    expect(valueOf(POST_TITLE)).toBe('');
    expect(valueOf(POST_CONTENT)).toBe('');
    expect(button('createPost').disabled).toBe(true);
  });

  it('empties the metric and marks fields', async () => {
    openClassA('metrics');
    type(await markField(), '8');
    type(screen.getByPlaceholderText(METRIC_NAME), 'Quiz');
    type(screen.getByPlaceholderText(METRIC_UNIT), 'points');

    await switchToClassB();

    expect((await markField()).value).toBe('');
    expect(valueOf(METRIC_NAME)).toBe('');
    expect(valueOf(METRIC_UNIT)).toBe('');
    expect(button('createMetric').disabled).toBe(true);
    expect(button('saveMetrics').disabled).toBe(true);
  });
});

describe('failed saves', () => {
  const expectSaveError = () =>
    waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(SAVE_ERROR)
    );

  it('reports a failed post and keeps the text', async () => {
    api.createWorkspaceCoursePost.mockRejectedValue(new Error('offline'));
    openClassA('assignments');
    type(await screen.findByPlaceholderText(POST_TITLE), 'Homework');
    type(screen.getByPlaceholderText(POST_CONTENT), 'Read page 4');

    fireEvent.click(button('createPost'));

    await expectSaveError();
    expect(valueOf(POST_TITLE)).toBe('Homework');
    expect(valueOf(POST_CONTENT)).toBe('Read page 4');
  });

  it('reports a failed metric and keeps its name and unit', async () => {
    api.createWorkspaceCourseIndicator.mockRejectedValue(new Error('offline'));
    openClassA('metrics');
    type(await screen.findByPlaceholderText(METRIC_NAME), 'Quiz');
    type(screen.getByPlaceholderText(METRIC_UNIT), 'points');

    fireEvent.click(button('createMetric'));

    await expectSaveError();
    expect(valueOf(METRIC_NAME)).toBe('Quiz');
    expect(valueOf(METRIC_UNIT)).toBe('points');
  });

  it('reports failed marks and keeps them', async () => {
    api.updateWorkspaceCourseIndicators.mockRejectedValue(new Error('offline'));
    openClassA('metrics');
    type(await markField(), '8');

    fireEvent.click(button('saveMetrics'));

    await expectSaveError();
    expect((await markField()).value).toBe('8');
    expect(api.updateWorkspaceCourseIndicators).toHaveBeenCalledWith(
      'center',
      'class-a',
      [{ indicator_id: 'homework', user_id: 'learner', value: 8 }]
    );
  });
});

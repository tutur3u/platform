import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ModulesPageClient } from './modules-page-client';

const api = vi.hoisted(() => ({
  archiveWorkspaceCourse: vi.fn(),
  createWorkspaceCourse: vi.fn(),
  listWorkspaceCourses: vi.fn(),
  publishWorkspaceCourse: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({
  useTranslations: (namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key,
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
}));

const SAVE_ERROR = 'common.error_saving_content';
const nameField = () =>
  screen.getByPlaceholderText<HTMLInputElement>(
    'teachModules.createNamePlaceholder'
  );
const descriptionField = () =>
  screen.getByPlaceholderText<HTMLInputElement>(
    'teachModules.createDescriptionPlaceholder'
  );
const createButton = () =>
  screen.getByRole('button', { name: 'teachModules.createCourse' });

beforeEach(() => {
  api.listWorkspaceCourses.mockResolvedValue({
    data: [{ description: null, id: 'course', name: 'Biology' }],
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ModulesPageClient workspaceName="Center" wsId="center" />
    </QueryClientProvider>
  );
}

function typeCourse() {
  fireEvent.change(nameField(), { target: { value: 'Physics' } });
  fireEvent.change(descriptionField(), { target: { value: 'Year one' } });
}

const expectSaveError = () =>
  waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(SAVE_ERROR)
  );

it('reports a failed creation, keeps the text and allows another try', async () => {
  api.createWorkspaceCourse
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({});
  renderPage();
  typeCourse();

  fireEvent.click(createButton());

  await expectSaveError();
  expect(nameField().value).toBe('Physics');
  expect(descriptionField().value).toBe('Year one');

  await waitFor(() => expect(createButton()).toHaveProperty('disabled', false));
  fireEvent.click(createButton());
  await waitFor(() => expect(nameField().value).toBe(''));
  expect(descriptionField().value).toBe('');
  expect(api.createWorkspaceCourse).toHaveBeenCalledTimes(2);
});

it('creates one course on a double click and clears the text on success', async () => {
  let finish: () => void = () => {};
  api.createWorkspaceCourse.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  renderPage();
  typeCourse();

  const button = createButton();
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(api.createWorkspaceCourse).toHaveBeenCalled());

  expect(nameField().value).toBe('Physics');
  await act(async () => finish());
  await waitFor(() => expect(nameField().value).toBe(''));
  expect(descriptionField().value).toBe('');
  expect(api.createWorkspaceCourse).toHaveBeenCalledExactlyOnceWith('center', {
    description: 'Year one',
    name: 'Physics',
  });
  expect(toast.error).not.toHaveBeenCalled();
});

it('keeps the name typed for the next course while one is being created', async () => {
  let finish: () => void = () => {};
  api.createWorkspaceCourse.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  renderPage();
  typeCourse();
  fireEvent.click(createButton());
  await waitFor(() => expect(api.createWorkspaceCourse).toHaveBeenCalled());

  fireEvent.change(nameField(), { target: { value: 'Chemistry' } });
  await act(async () => finish());

  await waitFor(() => expect(descriptionField().value).toBe(''));
  expect(nameField().value).toBe('Chemistry');
});

it.each([
  ['publish', api.publishWorkspaceCourse],
  ['archive', api.archiveWorkspaceCourse],
])('reports a failed %s', async (action, request) => {
  request.mockRejectedValue(new Error('offline'));
  renderPage();

  fireEvent.click(
    await screen.findByRole('button', { name: `teachModules.${action}` })
  );

  await expectSaveError();
  expect(request).toHaveBeenCalledOnce();
});

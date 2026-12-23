import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { SettingsPage } from './settings-page';

const mocks = vi.hoisted(() => ({
  getBootstrap: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  getTulearnBootstrap: mocks.getBootstrap,
  updateTulearnProfile: mocks.update,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ setTheme: vi.fn(), theme: 'system' }),
}));

vi.mock('../language-switcher', () => ({ LanguageSwitcher: () => null }));

vi.mock('./shared', () => ({
  Section: ({ children }: ComponentProps<'div'>) => <div>{children}</div>,
  SurfaceCard: ({ children }: ComponentProps<'div'>) => <div>{children}</div>,
  SurfaceIcon: () => null,
  usePageMotion: () => ({ current: null }),
}));

const profile = (display_name: string) => ({
  linkedStudents: [],
  profile: {
    avatar_url: null,
    display_name,
    email: 'learner@example.com',
    id: 'learner',
  },
  workspaces: [],
});

const page = (client: QueryClient) => (
  <QueryClientProvider client={client}>
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <SettingsPage />
    </NextIntlClientProvider>
  </QueryClientProvider>
);

function showPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return { client, ...render(page(client)) };
}

const nameField = () =>
  screen.getByLabelText<HTMLInputElement>(en.settings.displayName);
const saveButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: en.common.save });
const typeName = (value: string) =>
  fireEvent.change(nameField(), { target: { value } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getBootstrap.mockResolvedValue(profile('Minh An'));
});

afterEach(cleanup);

it('starts with the saved name and saves only a new, filled-in name', async () => {
  showPage();
  await waitFor(() => expect(nameField().value).toBe('Minh An'));
  expect(saveButton().disabled).toBe(true);

  for (const name of ['', '   ', ' Minh An ']) {
    typeName(name);
    expect(saveButton().disabled).toBe(true);
  }

  typeName('Alex Morgan');
  expect(saveButton().disabled).toBe(false);
});

it('confirms a saved name and shows it after leaving and returning', async () => {
  mocks.update.mockImplementation(async ({ displayName }) => {
    mocks.getBootstrap.mockResolvedValue(profile(displayName));
    return { message: 'ok' };
  });
  const { client, unmount } = showPage();
  await waitFor(() => expect(nameField().value).toBe('Minh An'));

  typeName(' Alex Morgan ');
  fireEvent.click(saveButton());

  await waitFor(() =>
    expect(mocks.toastSuccess.mock.calls).toEqual([
      [en['settings-account']['profile-updated']],
    ])
  );
  expect(mocks.update.mock.calls).toEqual([[{ displayName: 'Alex Morgan' }]]);
  await waitFor(() => expect(mocks.getBootstrap).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(saveButton().disabled).toBe(true));
  expect(mocks.toastError).not.toHaveBeenCalled();

  unmount();
  render(page(client));

  expect(nameField().value).toBe('Alex Morgan');
});

it('keeps the typed name after a failed save and allows another try', async () => {
  mocks.update.mockRejectedValue(new Error('server detail'));
  showPage();
  await waitFor(() => expect(nameField().value).toBe('Minh An'));

  typeName('Alex Morgan');
  fireEvent.click(saveButton());

  await waitFor(() =>
    expect(mocks.toastError.mock.calls).toEqual([
      [en['settings-account']['error-occurred']],
    ])
  );
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  expect(nameField().value).toBe('Alex Morgan');
  expect(mocks.toastSuccess).not.toHaveBeenCalled();
});

it('keeps what was typed when the profile loads late', async () => {
  let load = (_data: ReturnType<typeof profile>) => {};
  mocks.getBootstrap.mockReturnValue(
    new Promise((resolve) => {
      load = resolve;
    })
  );
  showPage();

  typeName('Alex');
  await act(async () => load(profile('Minh An')));

  expect(await screen.findByDisplayValue('learner@example.com')).toBeTruthy();
  expect(nameField().value).toBe('Alex');
});

it('shows the email read-only and says where to change it', async () => {
  showPage();
  const email = await screen.findByDisplayValue<HTMLInputElement>(
    'learner@example.com'
  );

  expect(email.readOnly).toBe(true);
  const note = screen.getByText(
    en['satellite-account-settings'].email_managed_centrally
  );
  expect(email.getAttribute('aria-describedby')).toBe(note.id);
});

it('has no Focus mode', async () => {
  showPage();
  await waitFor(() => expect(nameField().value).toBe('Minh An'));

  expect(screen.queryByText(en.settings.focusMode)).toBeNull();
  expect(screen.queryByText(en.settings.focus.balanced)).toBeNull();
});

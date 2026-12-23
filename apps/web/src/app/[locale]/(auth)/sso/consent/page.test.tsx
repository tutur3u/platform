// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';

import { render, screen } from '@testing-library/react';
import { SsoError } from '@tuturuuu/sso';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  consentIdentity: vi.fn(),
  consentRemembered: vi.fn(),
  mayContinue: vi.fn(),
  csrfFor: vi.fn(() => 'csrf-token-1'),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'sealed' }) }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/lib/sso/browser-state', () => ({
  cookieName: (handle: string) => `sso-${handle}`,
  csrfFor: mocks.csrfFor,
  handleSchema: {
    safeParse: (value: unknown) =>
      typeof value === 'string' && /^tx-[a-z0-9]+$/u.test(value)
        ? { data: value, success: true }
        : { success: false },
  },
  unseal: async () => ({ sealed: true }),
}));
vi.mock('@/lib/sso/config', () => ({
  configuration: () => ({ origin: 'https://tuturuuu.com' }),
  enabled: () => true,
}));
vi.mock('@/lib/sso/identity', () => ({
  consentIdentity: mocks.consentIdentity,
}));
vi.mock('@/lib/sso/remembered-consent', () => ({
  consentRemembered: mocks.consentRemembered,
  mayContinue: mocks.mayContinue,
}));
vi.mock('@/lib/sso/store', () => ({ adminClient: async () => ({}) }));
vi.mock('./reauthenticate', () => ({
  Reauthenticate: ({ loginPath }: { loginPath: string }) => (
    <a data-testid="reauthenticate" href={loginPath}>
      reauthenticate
    </a>
  ),
}));

import ConsentPage from './page';

async function renderPage(search: { transaction?: string; denied?: string }) {
  render(
    await ConsentPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve(search),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consentRemembered.mockResolvedValue(false);
  mocks.mayContinue.mockReturnValue(true);
  mocks.consentIdentity.mockResolvedValue({
    actor: { email: 'person@example.com', id: 'user-1' },
    current: { name: 'Example LMS' },
    nameRequired: false,
  });
});

it('keeps the decision POST, its CSRF field and both decisions', async () => {
  await renderPage({ transaction: 'tx-abc123' });

  const allow = screen.getByRole('button', { name: 'approve' });
  const form = allow.closest('form');
  expect(form).toHaveAttribute('method', 'post');
  expect(form).toHaveAttribute(
    'action',
    '/api/v1/sso/transactions/tx-abc123/decision'
  );
  const csrf = form?.querySelector('input[name="csrf"]');
  expect(csrf).toHaveAttribute('type', 'hidden');
  expect(csrf).toHaveAttribute('value', 'csrf-token-1');
  expect(mocks.csrfFor).toHaveBeenCalledWith(
    { sealed: true },
    expect.objectContaining({ id: 'user-1' })
  );
  expect(form?.querySelector('input[name="locale"]')).toHaveAttribute(
    'value',
    'en'
  );
  expect(allow).toHaveAttribute('type', 'submit');
  expect(allow).toHaveAttribute('name', 'decision');
  expect(allow).toHaveAttribute('value', 'approve');
  const deny = screen.getByRole('button', { name: 'deny' });
  expect(deny.closest('form')).toBe(form);
  expect(deny).toHaveAttribute('value', 'deny');

  expect(
    screen.getByRole('heading', { level: 1, name: 'share_title:Example LMS' })
  ).toBeInTheDocument();
  expect(screen.getByText('signed_in_as:person@example.com')).toBeVisible();
  expect(screen.getByTestId('auth-illustration-consent')).toBeInTheDocument();
});

it('offers one click and a way out with an approval from this session', async () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, 'submit');
  const request = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit');
  mocks.consentRemembered.mockResolvedValue(true);
  await renderPage({ transaction: 'tx-abc123' });
  const go = screen.getByRole('button', {
    name: 'continue_as:person@example.com',
  });
  const form = go.closest('form');
  expect(form).toHaveAttribute('method', 'post');
  expect(form).toHaveAttribute(
    'action',
    '/api/v1/sso/transactions/tx-abc123/decision'
  );
  expect(Object.fromEntries(new FormData(form as HTMLFormElement))).toEqual({
    csrf: 'csrf-token-1',
    locale: 'en',
  });
  const cancel = screen.getByRole('button', { name: 'cancel' });
  expect(cancel.closest('form')).toBe(form);
  for (const [button, choice] of [
    [go, 'continue'],
    [cancel, 'deny'],
  ] as const) {
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).toHaveAttribute('name', 'decision');
    expect(button).toHaveAttribute('value', choice);
  }
  expect(screen.getByRole('link', { name: 'not_you' })).toHaveAttribute(
    'href',
    '/logout'
  );
  expect(screen.queryByRole('button', { name: 'approve' })).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  submit.mockRestore();
  request.mockRestore();
});

it('says that the approval is kept while it asks', async () => {
  await renderPage({ transaction: 'tx-abc123' });
  expect(screen.getByText('remember_notice')).toBeVisible();
});

it('says that it asks each time when the request can never go on', async () => {
  mocks.mayContinue.mockReturnValue(false);
  await renderPage({ transaction: 'tx-abc123' });
  expect(screen.getByText('each_login:Example LMS')).toBeVisible();
  expect(screen.queryByText('remember_notice')).toBeNull();
});

it('shows the denied state without a form', async () => {
  await renderPage({ denied: '1' });
  expect(
    screen.getByRole('heading', { level: 1, name: 'denied' })
  ).toBeInTheDocument();
  expect(document.querySelector('form')).toBeNull();
});

it('rejects a malformed transaction before reading identity', async () => {
  await expect(renderPage({ transaction: '../evil' })).rejects.toThrow(
    'NEXT_NOT_FOUND'
  );
  expect(mocks.consentIdentity).not.toHaveBeenCalled();
});

it('sends an MFA step-up to the reauthenticate card with the mfa=totp login path', async () => {
  mocks.consentIdentity.mockRejectedValue(
    new SsoError({ code: 'mfa_required' })
  );
  await renderPage({ transaction: 'tx-abc123' });
  expect(screen.getByTestId('reauthenticate')).toHaveAttribute(
    'href',
    `/en/login?mfa=totp&nextUrl=${encodeURIComponent('/en/sso/consent?transaction=tx-abc123')}`
  );
  expect(document.querySelector('form')).toBeNull();
});

it('asks for sign-in when the session cannot authorise the consent', async () => {
  mocks.consentIdentity.mockRejectedValue(new SsoError({ code: 'forbidden' }));
  await renderPage({ transaction: 'tx-abc123' });
  expect(screen.getByRole('link', { name: 'sign_in' })).toHaveAttribute(
    'href',
    expect.stringContaining('/en/login?mfa=totp&nextUrl=')
  );
});

it('treats a changed session as denied', async () => {
  mocks.consentIdentity.mockRejectedValue(
    new SsoError({ code: 'session_changed' })
  );
  await renderPage({ transaction: 'tx-abc123' });
  expect(
    screen.getByRole('heading', { level: 1, name: 'denied' })
  ).toBeInTheDocument();
});

it('asks for a missing name instead of offering consent', async () => {
  mocks.consentIdentity.mockResolvedValue({
    actor: { email: 'person@example.com', id: 'user-1' },
    current: { name: 'Example LMS' },
    nameRequired: true,
  });
  await renderPage({ transaction: 'tx-abc123' });
  expect(
    screen.getByRole('heading', { level: 1, name: 'name_required_title' })
  ).toBeInTheDocument();
  expect(screen.getByText('name_required:Example LMS')).toBeVisible();
  const save = screen.getByRole('button', { name: 'save_name' });
  expect(save.closest('form')).toHaveAttribute(
    'action',
    '/api/v1/sso/transactions/tx-abc123/name'
  );
  // Nothing is guessed for the person.
  expect(screen.getByLabelText('given_name_label')).toHaveValue('');
  expect(screen.getByLabelText('family_name_label')).toHaveValue('');
  expect(screen.queryByRole('button', { name: 'approve' })).toBeNull();
});

it('explains an address awaiting approval', async () => {
  mocks.consentIdentity.mockRejectedValue(
    new SsoError({ code: 'email_review_required' })
  );
  await renderPage({ transaction: 'tx-abc123' });
  expect(
    screen.getByRole('heading', { level: 1, name: 'email_review_title' })
  ).toBeInTheDocument();
  expect(screen.getByText('email_review_required')).toBeVisible();
  expect(document.querySelector('form')).toBeNull();
});

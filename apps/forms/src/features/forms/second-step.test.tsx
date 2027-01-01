import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SharedFormContent from '@/app/[locale]/f/[shareCode]/content';
import LoginPage from '@/app/[locale]/login/page';
import en from '../../../messages/en.json';
import vi_ from '../../../messages/vi.json';
import { useSaveFormMutation } from './hooks';
import { showRequestError } from './request-error';
import { createTestFormDefinition } from './test-support/form-fixtures';

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSession: async () => null,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/cloudflare/turnstile/client', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/cloudflare/turnstile/client')
  >()),
  resolveTurnstileClientState: () => ({
    siteKey: undefined,
    isRequired: false,
    canRenderWidget: false,
  }),
}));

const base = createTestFormDefinition();
const image = { storagePath: '', url: '', alt: '' };
const form = {
  ...base,
  settings: { ...base.settings, autoAdvance: false, welcomeEnabled: false },
  sections: [
    {
      id: 'section',
      title: 'Section',
      description: '',
      image,
      questions: [
        {
          id: 'answer',
          sectionId: 'section',
          type: 'short_text' as const,
          title: 'Your answer',
          description: '',
          required: true,
          image,
          settings: {},
          options: [],
        },
      ],
    },
  ],
};

const request = vi.fn<typeof fetch>();
const open = vi.fn();
const refused = () =>
  Response.json(
    { code: 'MFA_REQUIRED', error: 'MFA verification required' },
    { status: 403 }
  );

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    {children}
  </QueryClientProvider>
);
const page = () =>
  render(<SharedFormContent form={form} shareCode="abcdef" sessionId="s1" />, {
    wrapper,
  });
const submit = () =>
  fireEvent.click(
    screen.getByRole('button', { name: 'runtime.submit_response' })
  );
const sentAnswers = () =>
  request.mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)).answers as unknown
  );
const message = expect.objectContaining({
  id: 'forms-second-step',
  description: 'toast.second_step_description',
  duration: Number.POSITIVE_INFINITY,
  action: expect.objectContaining({ label: 'toast.enter_code' }),
});

beforeEach(() => {
  localStorage.clear();
  toast.error.mockReset();
  request.mockReset();
  open.mockReset();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('open', open);
  window.history.replaceState(null, '', '/f/abcdef?source=mail');
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { __tuturuuuAppBase?: string }).__tuturuuuAppBase;
  localStorage.clear();
});

describe('a public form when the second sign-in step is due', () => {
  it('shows the way to the code, keeps the answer and sends it on the next try', async () => {
    request.mockResolvedValueOnce(refused());
    request.mockResolvedValueOnce(
      Response.json({ responseId: 'r1' }, { status: 201 })
    );
    page();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'My answer' },
    });
    submit();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'toast.second_step_required',
        message
      )
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox')).toHaveValue('My answer');
    expect(open).not.toHaveBeenCalled();

    submit();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(sentAnswers()).toEqual([
      { answer: 'My answer' },
      { answer: 'My answer' },
    ]);
    await waitFor(() =>
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    );
  });

  it('brings the answer back when the page is opened again after the code', async () => {
    request.mockResolvedValueOnce(refused());
    request.mockResolvedValueOnce(
      Response.json({ responseId: 'r1' }, { status: 201 })
    );
    const first = page();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'My answer' },
    });
    submit();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    first.unmount();

    page();
    await waitFor(() =>
      expect(screen.getByRole('textbox')).toHaveValue('My answer')
    );
    submit();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(sentAnswers()[1]).toEqual({ answer: 'My answer' });
  });

  it('keeps the answer and the server text for any other refusal', async () => {
    request.mockResolvedValueOnce(
      Response.json({ error: 'Too many requests' }, { status: 400 })
    );
    page();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'My answer' },
    });
    submit();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Too many requests')
    );
    expect(screen.getByRole('textbox')).toHaveValue('My answer');
  });
});

describe('the message', () => {
  const clickCode = () => {
    showRequestError((key) => key, { code: 'MFA_REQUIRED' }, 'fallback');
    toast.error.mock.calls[0]?.[1].action.onClick();
  };

  it.each([
    ['', '/f/abcdef'],
    ['/forms', '/forms/f/abcdef'],
  ])(
    'opens sign-in in a new tab and comes back to the page (base "%s")',
    (appBase, path) => {
      (globalThis as { __tuturuuuAppBase?: string }).__tuturuuuAppBase =
        appBase;
      window.history.replaceState(null, '', `${path}?source=mail`);
      clickCode();
      expect(open).toHaveBeenCalledExactlyOnceWith(
        `${appBase}/login?refresh=1&mfa=totp&next=${encodeURIComponent('/f/abcdef?source=mail')}`,
        '_blank',
        'noopener'
      );
      expect(window.location.pathname).toBe(path);
    }
  );

  it.each([
    ['totp', 'totp'],
    ['anything-else', null],
    [undefined, null],
  ])('passes only the code step on to sign-in (%s)', async (mfa, passed) => {
    redirect.mockReset();
    await LoginPage({
      searchParams: Promise.resolve({ refresh: '1', mfa, next: '/f/abcdef' }),
    });
    const login = new URL(redirect.mock.calls[0]?.[0]);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('mfa')).toBe(passed);
    expect(
      new URL(login.searchParams.get('returnUrl') ?? '').searchParams.get(
        'nextUrl'
      )
    ).toBe('/f/abcdef');
  });

  it('has its texts in English and Vietnamese', () => {
    for (const { forms } of [en, vi_])
      for (const key of [
        'enter_code',
        'second_step_description',
        'second_step_required',
      ] as const)
        expect(forms.toast[key]).toBeTruthy();
    expect(en.forms.toast.enter_code).not.toBe(vi_.forms.toast.enter_code);
  });
});

describe('the studio when the second sign-in step is due', () => {
  it.each([false, true])(
    'shows the message for a refused save (autosave: %s)',
    async (isAutosave) => {
      request.mockResolvedValueOnce(refused());
      const { result } = renderHook(
        () => useSaveFormMutation({ wsId: 'ws', formId: 'form' }),
        { wrapper }
      );
      await act(() =>
        result.current
          .mutateAsync({ payload: { title: 'Survey' } as never, isAutosave })
          .catch(() => undefined)
      );
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(
        'toast.second_step_required',
        message
      );
    }
  );
});

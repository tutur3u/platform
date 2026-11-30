// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusedContinueStep } from './focused-continue-step';

const search = vi.hoisted(() => ({ value: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search.value),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values ? `${key}:${Object.values(values).join(',')}` : key,
}));

afterEach(() => {
  cleanup();
  search.value = '';
});

function renderStep(accountLink: boolean, onContinue = vi.fn()) {
  render(
    <FocusedContinueStep
      accountLink={accountLink}
      appName="Upskii"
      autoContinue={false}
      busy={false}
      canContinue
      continuing={false}
      onContinue={onContinue}
      onUseAnotherAccount={vi.fn()}
      session={{ avatarUrl: null, name: 'Ada' }}
    />
  );
  return onContinue;
}

describe('FocusedContinueStep account link', () => {
  it('names the link before the user continues', () => {
    const onContinue = renderStep(true);
    expect(screen.getByText('login.account_link_notice:Upskii')).toBeDefined();
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /continue_as/ }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'login.use_another_account' })
    ).toBeDefined();
  });

  it('shows no link notice for a sign-in', () => {
    renderStep(false);
    expect(screen.queryByText(/account_link_notice/)).toBeNull();
  });

  it('asks for the link and live-class Meet access on one screen', () => {
    search.value = 'liveClass=1';
    const onContinue = renderStep(true);
    expect(screen.getByText('login.account_link_notice:Upskii')).toBeDefined();
    expect(
      screen.getByText('account_link_live_class_title:Upskii')
    ).toBeDefined();
    expect(screen.getByText('account_link_live_class_create')).toBeDefined();
    expect(
      screen.getByText('account_link_live_class_limits:Upskii')
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /continue_as/ }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('never shows the Meet request outside an account link', () => {
    search.value = 'liveClass=1';
    renderStep(false);
    expect(screen.queryByTestId('account-link-live-class')).toBeNull();
  });
});

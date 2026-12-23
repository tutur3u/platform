// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonalWorkspaceCollaborationBanner } from '../personal-workspace-collaboration-banner';
import PersonalWorkspaceNotice from './personal-workspace-notice';

const mocks = vi.hoisted(() => ({ toastInfo: vi.fn() }));

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { info: mocks.toastInfo } }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const NOTE = 'personal_workspace_collaboration_note';
const root = document.documentElement;

function Both() {
  return (
    <>
      <PersonalWorkspaceCollaborationBanner />
      <PersonalWorkspaceNotice />
    </>
  );
}

describe('PersonalWorkspaceNotice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    root.removeAttribute('data-desktop-shell');
  });

  it('leaves the website with the toast only', () => {
    render(<Both />);
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
  });

  it('shows the notice in the page, and no toast, in the desktop app', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(<Both />);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('stays closed after it was closed once', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    const first = render(<Both />);
    act(() => screen.getByRole('button', { name: 'close' }).click());
    expect(screen.queryByText(NOTE)).toBeNull();
    first.unmount();
    render(<Both />);
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('follows the attribute when the app sets it again', async () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(<PersonalWorkspaceNotice />);
    act(() => root.removeAttribute('data-desktop-shell'));
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
    act(() => root.setAttribute('data-desktop-shell', 'apps'));
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
  });

  it('renders nothing on the server', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    expect(renderToString(<PersonalWorkspaceNotice />)).toBe('');
  });
});

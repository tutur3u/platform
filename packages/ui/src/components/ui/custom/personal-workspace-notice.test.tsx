// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonalWorkspaceToast } from './personal-workspace-toast';
import { PersonalWorkspaceNotice } from './personal-workspace-notice';

const mocks = vi.hoisted(() => ({ toastInfo: vi.fn() }));

vi.mock('../sonner', () => ({ toast: { info: mocks.toastInfo } }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const NOTE = 'personal_workspace_collaboration_note';
const root = document.documentElement;

function Both({ wsId = 'ws-1' }: { wsId?: string }) {
  return (
    <>
      <PersonalWorkspaceToast wsId={wsId} />
      <PersonalWorkspaceNotice wsId={wsId} />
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

  it('still shows for a second account on the same computer', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    const first = render(<Both wsId="ws-1" />);
    act(() => screen.getByRole('button', { name: 'close' }).click());
    first.unmount();
    render(<Both wsId="ws-2" />);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it('shows and closes when the browser blocks storage', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    const blocked = vi.spyOn(window, 'localStorage', 'get');
    blocked.mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    render(<Both />);
    act(() => screen.getByRole('button', { name: 'close' }).click());
    expect(screen.queryByText(NOTE)).toBeNull();
    blocked.mockRestore();
  });

  it('keeps the website toast when the app does not draw the apps', () => {
    root.setAttribute('data-desktop-shell', 'titlebar');
    render(<Both />);
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
  });

  it('follows the attribute when the app sets it again', async () => {
    root.setAttribute('data-desktop-shell', 'apps');
    render(<PersonalWorkspaceNotice wsId="ws-1" />);
    act(() => root.removeAttribute('data-desktop-shell'));
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
    act(() => root.setAttribute('data-desktop-shell', 'apps'));
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
  });

  it('renders nothing on the server', () => {
    root.setAttribute('data-desktop-shell', 'apps');
    expect(renderToString(<PersonalWorkspaceNotice wsId="ws-1" />)).toBe('');
  });
});

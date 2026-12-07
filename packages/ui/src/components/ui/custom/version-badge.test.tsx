import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VersionBadge, VersionBadgeSetting } from './version-badge';

const mockUseUserBooleanConfig = vi.fn();

vi.mock('@tuturuuu/ui/hooks/use-user-config', () => ({
  useUserBooleanConfig: (...args: unknown[]) =>
    mockUseUserBooleanConfig(...args),
}));

vi.mock('next-intl', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next-intl')>();
  const format = actual.createFormatter({
    locale: 'en',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  return {
    useFormatter: () => format,
    useNow: () => new Date('2026-05-27T10:05:00.000Z'),
    useTimeZone: () => 'Asia/Ho_Chi_Minh',
    useTranslations: () => (key: string) => key,
  };
});

vi.mock('@tuturuuu/ui/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const release = {
  appName: 'Calendar',
  builtAt: '2026-05-27T10:00:00.000Z',
  commitHash: 'abcdef1234567890',
  commitMessage: 'feat: ship version badge',
  deploymentStamp: 'deploy-2026-05-27',
  deploymentUrl: 'https://calendar.tuturuuu.com',
  environment: 'production',
  refName: 'production',
  shortCommitHash: 'abcdef1',
  version: '0.1.0',
};

describe('VersionBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing while the account config is disabled', () => {
    mockUseUserBooleanConfig.mockReturnValue({
      isLoading: false,
      value: false,
    });

    const { container } = render(<VersionBadge release={release} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('shows the build time as relative time and toggles the exact time', () => {
    mockUseUserBooleanConfig.mockReturnValue({
      isLoading: false,
      value: true,
    });

    render(<VersionBadge release={release} />);

    const toggle = screen.getByRole('button', {
      name: /built_at_toggle_label/,
    });
    const exact = 'May 27, 2026, 5:00:00 PM GMT+7';
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveAttribute('title', exact);
    expect(toggle.querySelector('time')).toHaveAttribute(
      'datetime',
      '2026-05-27T10:00:00.000Z'
    );

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(exact)).toBeInTheDocument();
    expect(toggle).toHaveAttribute('title', '5 minutes ago');
  });

  it('reads a build clock ahead of the viewer as now, not the future', () => {
    mockUseUserBooleanConfig.mockReturnValue({
      isLoading: false,
      value: true,
    });

    render(
      <VersionBadge
        release={{ ...release, builtAt: '2026-05-27T10:06:00.000Z' }}
      />
    );

    expect(screen.getByText('now')).toBeInTheDocument();
  });

  it('shows a build without a timestamp as not available', () => {
    mockUseUserBooleanConfig.mockReturnValue({
      isLoading: false,
      value: true,
    });

    render(<VersionBadge release={{ ...release, builtAt: 'local' }} />);

    expect(screen.getAllByText('not_available').length).toBeGreaterThan(0);
    expect(
      screen.queryByRole('button', { name: /built_at_toggle_label/ })
    ).not.toBeInTheDocument();
  });
});

describe('VersionBadgeSetting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when the user cannot manage the setting', () => {
    mockUseUserBooleanConfig.mockReturnValue({
      isLoading: false,
      isPending: false,
      setValue: vi.fn(),
      value: false,
    });

    const { container } = render(<VersionBadgeSetting canManage={false} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('offers hide-until-hover only while the badge is shown', () => {
    mockUseUserBooleanConfig.mockImplementation(
      (_configId: string, defaultValue: boolean) => ({
        isLoading: false,
        isPending: false,
        setValue: vi.fn(),
        value: defaultValue,
      })
    );

    render(<VersionBadgeSetting canManage />);

    expect(screen.getByLabelText('setting_toggle_label')).toBeInTheDocument();
    expect(
      screen.queryByLabelText('hide_until_hover_title')
    ).not.toBeInTheDocument();
  });

  it('saves the hide-until-hover choice for the account', () => {
    const setHideUntilHover = vi.fn();
    mockUseUserBooleanConfig.mockImplementation((configId: string) => ({
      isLoading: false,
      isPending: false,
      setValue:
        configId === 'VERSION_BADGE_HIDE_UNTIL_HOVER'
          ? setHideUntilHover
          : vi.fn(),
      value: true,
    }));

    render(<VersionBadgeSetting canManage />);
    fireEvent.click(screen.getByLabelText('hide_until_hover_title'));

    expect(setHideUntilHover).toHaveBeenCalledWith(false);
  });
});

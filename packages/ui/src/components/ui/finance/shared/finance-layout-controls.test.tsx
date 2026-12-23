import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FinanceRouteProvider } from '../finance-route-context';
import { FinanceLayoutControls } from './finance-layout-controls';

const mocks = vi.hoisted(() => ({ pathname: '' }));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

it.each([
  { prefix: '', pathname: '/ws-1', toggles: 0 },
  { prefix: '', pathname: '/ws-1/', toggles: 0 },
  { prefix: '', pathname: '/ws-1/wallets', toggles: 1 },
  { prefix: '', pathname: '/ws-1/transactions/t1', toggles: 1 },
  { prefix: '/finance', pathname: '/ws-1/finance', toggles: 0 },
  { prefix: '/finance', pathname: '/ws-1/finance/wallets', toggles: 1 },
])(
  'renders $toggles layout toggles at $pathname',
  ({ prefix, pathname, toggles }) => {
    mocks.pathname = pathname;
    const { container } = render(
      <FinanceRouteProvider prefix={prefix}>
        <FinanceLayoutControls />
      </FinanceRouteProvider>
    );
    expect(screen.queryAllByRole('button')).toHaveLength(toggles);
    // No empty row stays behind on the Overview.
    if (!toggles) expect(container).toBeEmptyDOMElement();
  }
);

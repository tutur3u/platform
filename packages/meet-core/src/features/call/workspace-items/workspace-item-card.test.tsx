// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import type { WorkspaceItemCard as Card } from './types';
import { WorkspaceItemCard } from './workspace-item-card';

afterEach(cleanup);

const href = 'https://tasks.example.test/ws/tasks/t1';
const full: Card = {
  access: 'full',
  app: 'tasks',
  itemKind: 'task',
  title: 'Ship v1',
  href,
};

function renderCard(
  card: Card | undefined,
  controls?: { onSwitch: () => void; onClose: () => void },
  locale: 'en' | 'vi' = 'en'
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? enMessages : viMessages}
      onError={(error) => {
        throw error;
      }}
    >
      <WorkspaceItemCard card={card} controls={controls} />
    </NextIntlClientProvider>
  );
}

it('opens the full card in a new tab without an opener or referrer', () => {
  renderCard(full);
  expect(screen.getByText('Ship v1')).toBeTruthy();
  expect(screen.getByText('Tasks · Task')).toBeTruthy();
  const open = screen.getByRole('link', { name: 'Open' });
  expect(open.getAttribute('href')).toBe(href);
  expect(open.getAttribute('target')).toBe('_blank');
  expect(open.getAttribute('rel')).toBe('noopener noreferrer');
  expect(document.querySelector('iframe')).toBeNull();
});

it('shows the generic card without title, link or ids', () => {
  for (const card of [{ access: 'generic' } as const, undefined]) {
    const { container, unmount } = renderCard(card);
    expect(screen.getByText('A workspace item was shared')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent).not.toContain('Ship v1');
    unmount();
  }
});

it('treats a link that is not http(s) as the generic card', () => {
  renderCard({ ...full, href: 'javascript:alert(1)' });
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('Ship v1')).toBeNull();
  expect(screen.getByText('A workspace item was shared')).toBeTruthy();
});

it('shows Switch and Stop sharing only with host controls', () => {
  renderCard(full);
  expect(screen.queryByRole('button', { name: 'Switch item' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Stop sharing' })).toBeNull();
  cleanup();
  const controls = { onSwitch: vi.fn(), onClose: vi.fn() };
  renderCard(full, controls);
  fireEvent.click(screen.getByRole('button', { name: 'Switch item' }));
  fireEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
  expect(controls.onSwitch).toHaveBeenCalledTimes(1);
  expect(controls.onClose).toHaveBeenCalledTimes(1);
});

it('renders in Vietnamese', () => {
  renderCard({ access: 'generic' }, undefined, 'vi');
  expect(
    screen.getByText('Một mục trong không gian làm việc đã được chia sẻ')
  ).toBeTruthy();
});

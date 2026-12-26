import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HiveTopRightToolbar } from './hive-top-right-toolbar';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const style = document.createElement('style');
style.textContent = readFileSync(
  resolve(__dirname, '../../../../ui/src/desktop-shell.css'),
  'utf8'
);

beforeEach(() => {
  document.head.append(style);
});

afterEach(() => {
  style.remove();
  document.documentElement.removeAttribute('data-desktop-shell');
});

function renderToolbar(mode: 'world' | 'agents', chatOpen = false) {
  const onToggleChat = vi.fn();
  render(
    <HiveTopRightToolbar
      aiContextPanel={null}
      chatOpen={chatOpen}
      currentUser={{ id: 'member' }}
      miniMapCollapsed={false}
      mode={mode}
      npcLabCollapsed={false}
      onChangeMode={vi.fn()}
      onToggleChat={onToggleChat}
      onToggleInspector={vi.fn()}
      onToggleMiniMap={vi.fn()}
      onToggleNpcLab={vi.fn()}
      rightCollapsed={false}
      serverPicker={null}
    />
  );
  const trigger = screen.getByLabelText('Hive account');
  const group = trigger.parentElement;
  if (!group) throw new Error('Missing account group');
  return { group, trigger, onToggleChat };
}

it.each(['', 'apps', 'apps accounts', 'account', 'apps account'])(
  'keeps world controls and pairs the account divider with its trigger for %j',
  (parts) => {
    if (parts) document.documentElement.setAttribute('data-desktop-shell', parts);
    const { group, trigger } = renderToolbar('world');
    const divider = group.querySelector(
      '[data-slot="floating-bar-separator"]'
    );
    if (!divider) throw new Error('Missing account divider');
    const hidden = parts.split(' ').includes('account');
    expect(getComputedStyle(trigger).display === 'none').toBe(hidden);
    expect(getComputedStyle(divider).display === 'none').toBe(hidden);
    expect(screen.getByRole('button', { name: 'open_chat' })).toBeTruthy();
  }
);

it.each([
  { chatOpen: false, name: 'open_chat' },
  { chatOpen: true, name: 'close_chat' },
])('keeps $name usable with the native account menu', ({ chatOpen, name }) => {
  document.documentElement.setAttribute('data-desktop-shell', 'account');
  const { onToggleChat } = renderToolbar('world', chatOpen);
  fireEvent.click(screen.getByRole('button', { name, pressed: chatOpen }));
  expect(onToggleChat).toHaveBeenCalledTimes(1);
});

it('removes the entire account-only group from the toolbar gap layout', () => {
  document.documentElement.setAttribute('data-desktop-shell', 'account');
  const { group } = renderToolbar('agents');
  expect(getComputedStyle(group).display).toBe('none');
  expect(screen.getByRole('button', { name: 'mode_agents' })).toBeTruthy();
});

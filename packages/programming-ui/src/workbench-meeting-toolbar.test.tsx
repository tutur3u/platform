// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../apps/meet/messages/en.json';
import { WorkbenchMeetingToolbar } from './workbench-meeting-toolbar';

afterEach(cleanup);
const t = messages.programmingPlayground;
type Props = ComponentProps<typeof WorkbenchMeetingToolbar>;
type Playground = Extract<Props['controls'], { kind: 'playground' }>;

const playground = (overrides: Partial<Playground> = {}): Playground => ({
  kind: 'playground',
  editable: true,
  busy: false,
  pending: false,
  onRun: vi.fn(),
  onStop: vi.fn(),
  ...overrides,
});
const menuProps = (overrides: Partial<Props['menu']> = {}): Props['menu'] => ({
  title: 'Python playground',
  actions: [],
  hostActions: [],
  ...overrides,
});
function ui(overrides: Partial<Props> = {}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <WorkbenchMeetingToolbar
          language="python"
          onRuntime={vi.fn()}
          problem={false}
          files={{ files: ['main.py'], active: 'main.py', onSelect: vi.fn() }}
          controls={playground()}
          menu={menuProps()}
          {...overrides}
        />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
}
const openMenu = () =>
  fireEvent.keyDown(screen.getByRole('button', { name: t.more }), {
    key: 'Enter',
  });

it('rests as one row: language, files, Run and the menu', () => {
  const { container } = render(ui());
  expect(container.querySelectorAll('header')).toHaveLength(1);
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? t.run)
  ).toEqual([`${t.language}: Python`, t.run, t.more]);
  expect(screen.getByRole('tab', { name: 'main.py' })).toBeTruthy();
  // The project name waits in the menu instead of repeating the language.
  expect(screen.queryByText('Python playground')).toBeNull();
});

it('shows Stop only while there is something to stop', () => {
  const onStop = vi.fn();
  const { rerender } = render(ui());
  expect(screen.queryByRole('button', { name: t.stop })).toBeNull();
  rerender(ui({ controls: playground({ busy: true, onStop }) }));
  fireEvent.click(screen.getByRole('button', { name: t.stop }));
  expect(onStop).toHaveBeenCalledOnce();
  rerender(
    ui({ controls: playground({ pending: true, cancellable: true, onStop }) })
  );
  fireEvent.click(screen.getByRole('button', { name: t.stop }));
  expect(onStop).toHaveBeenCalledTimes(2);
});

it('keeps formatting in the menu, with the reason when it is unavailable', async () => {
  const onFormat = vi.fn();
  const format = {
    support: { supported: true, formatter: {} } as never,
    editable: true,
    pending: false,
    onFormat,
  };
  const { rerender } = render(ui({ menu: menuProps({ format }) }));
  openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: /^Format/ }));
  await waitFor(() => expect(onFormat).toHaveBeenCalledOnce());
  expect(screen.queryByRole('menu')).toBeNull();

  rerender(
    ui({
      menu: menuProps({
        format: {
          ...format,
          support: { supported: false, reason: 'rust' },
        },
      }),
    })
  );
  openMenu();
  const blocked = screen.getByRole('menuitem', { name: /^Format/ });
  expect(blocked.getAttribute('aria-disabled')).toBe('true');
  expect(blocked.textContent).toContain(t.formatUnsupportedRust);
});

it('opens a panel from the menu and returns focus when it closes', async () => {
  render(
    ui({
      menu: menuProps({
        panels: [
          { id: 'permissions', label: 'Permissions', count: 1, content: 'Who' },
        ],
      }),
    })
  );
  fireEvent.keyDown(
    screen.getByRole('button', { name: `${t.more}: Permissions 1` }),
    { key: 'Enter' }
  );
  const item = screen.getByRole('menuitem', { name: /Permissions/ });
  expect(item.textContent).toContain('1');
  fireEvent.click(item);
  const panel = await screen.findByRole('dialog', { name: 'Permissions' });
  expect(panel.textContent).toContain('Who');
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.keyDown(panel, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: `${t.more}: Permissions 1` })
    )
  );
});

it('keeps a panel closed after it goes away and comes back', async () => {
  const panels = [{ id: 'permissions', label: 'Permissions', content: 'Who' }];
  const { rerender } = render(ui({ menu: menuProps({ panels }) }));
  openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Permissions' }));
  await screen.findByRole('dialog', { name: 'Permissions' });
  rerender(ui({ menu: menuProps() }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  rerender(ui({ menu: menuProps({ panels }) }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('leaves focus where the person put it when suspending closes a panel', async () => {
  const menu = menuProps({
    panels: [{ id: 'runs', label: 'Run history', content: 'Runs' }],
  });
  const view = (suspended: boolean) => (
    <>
      <button type="button">Elsewhere</button>
      {ui({ menu, suspended })}
    </>
  );
  const { rerender } = render(view(false));
  openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Run history' }));
  await screen.findByRole('dialog', { name: 'Run history' });
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
  rerender(view(true));
  elsewhere.focus();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(document.activeElement).toBe(elsewhere);

  rerender(view(false));
  openMenu();
  rerender(view(true));
  elsewhere.focus();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
});

it('closes the menu and its panel when the workbench is suspended', async () => {
  const menu = menuProps({
    panels: [{ id: 'runs', label: 'Run history', content: 'Runs' }],
  });
  const { rerender } = render(ui({ menu }));
  openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Run history' }));
  await screen.findByRole('dialog', { name: 'Run history' });
  rerender(ui({ menu, suspended: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(ui({ menu }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('asks Mira from the menu, only for people who manage Mira', async () => {
  const onAnalyze = vi.fn();
  const mira = {
    presence: null,
    manage: true,
    pending: false,
    onAction: vi.fn(),
  };
  const { rerender } = render(
    ui({ menu: menuProps({ mira: { mira, editable: true, onAnalyze } }) })
  );
  openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: t.miraReview }));
  await screen.findByRole('dialog', { name: t.miraReview });
  fireEvent.click(screen.getByRole('button', { name: t.miraFixChat }));
  expect(onAnalyze).toHaveBeenCalledWith('chat', 'fix');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  rerender(
    ui({
      menu: menuProps({
        mira: { mira: { ...mira, manage: false }, editable: true, onAnalyze },
      }),
    })
  );
  openMenu();
  expect(screen.queryByRole('menuitem', { name: t.miraReview })).toBeNull();
});

it('shows a room problem beside Run instead of as a banner', () => {
  const { rerender } = render(ui({ notice: t.accessError }));
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toBe(t.accessError);
  expect(alert.closest('header')).toBeTruthy();
  // The chip cuts a long message, so pressing it shows all of it.
  fireEvent.click(screen.getByRole('button', { name: t.accessError }));
  expect(screen.getByRole('dialog').textContent).toBe(t.accessError);
  rerender(ui({ notice: t.accessError, suspended: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(ui({ notice: t.accessError }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('stacks who is here as avatars where the frame does not show them', () => {
  const { rerender } = render(
    ui({ people: ['Lan Tran', 'Minh', 'An', 'Binh', 'Chi'] })
  );
  const stack = screen.getByRole('img', {
    name: 'Lan Tran, Minh, An, Binh, Chi',
  });
  expect(stack.textContent).toBe('LMA+2');
  rerender(ui());
  expect(screen.queryByRole('img')).toBeNull();
});

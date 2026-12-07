import { fireEvent, render, screen, within } from '@testing-library/react';
import type { InternalApiWorkspaceSummary } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { useWorkspaceVisibility } from '../../../../hooks/use-workspace-visibility';
import {
  useWorkspacePickerShortcut,
  WorkspacePickerDialog,
} from '../workspace-picker-dialog';

beforeAll(() => {
  globalThis.ResizeObserver = class ResizeObserver {
    disconnect() {}
    observe() {}
    unobserve() {}
  };
});

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('../workspace-select-icon', () => ({
  WorkspaceIcon: () => <span aria-hidden="true" />,
}));

function ws(
  id: string,
  name: string,
  extra: Partial<InternalApiWorkspaceSummary> = {}
): InternalApiWorkspaceSummary {
  return {
    id,
    name,
    personal: false,
    avatar_url: null,
    logo_url: null,
    tier: 'FREE',
    ...extra,
  };
}

const personal = ws('own', 'Personal', { personal: true });
const internal = ws(ROOT_WORKSPACE_ID, 'Platform', { tier: 'ENTERPRISE' });
const pinned = ws('pin', 'Pinned studio', { tier: 'PRO' });
const recent = ws('recent', 'Recent lab');
const other = ws('other', 'All hands', { tier: 'PLUS' });
const guest = ws('guest', 'Guest board', { access_type: 'guest' });
const longName = ws(
  'long',
  'Northwind regional tutoring cooperative and evening learning collective',
  { tier: 'ENTERPRISE' }
);
const hidden = ws('hidden', 'Hidden loft', { tier: 'ENTERPRISE' });
const ALL = [
  other,
  hidden,
  longName,
  guest,
  recent,
  pinned,
  internal,
  personal,
];

function visibility(overrides = {}) {
  return {
    actorId: 'actor-1',
    known: true,
    hiddenIds: ['hidden'],
    pending: new Set<string>(),
    isError: false,
    updateError: null,
    setHidden: vi.fn().mockResolvedValue(undefined),
    refetch: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useWorkspaceVisibility>;
}

function prefs() {
  return {
    // Personal and Internal entries must be ignored by Pinned and Recent.
    pinned: ['pin', 'own', ROOT_WORKSPACE_ID],
    recent: ['recent', 'pin', ROOT_WORKSPACE_ID],
    record: vi.fn(),
    togglePin: vi.fn(),
  };
}

function renderPicker(
  overrides: Partial<Parameters<typeof WorkspacePickerDialog>[0]> = {}
) {
  const props = {
    currentId: 'pin',
    defaultId: 'other',
    onOpenChange: vi.fn(),
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onJoin: vi.fn(),
    onDefault: vi.fn(),
    open: true,
    preferences: prefs(),
    trigger: <button type="button">Open picker</button>,
    visibility: visibility(),
    workspaces: ALL,
    ...overrides,
  };
  return { ...render(<WorkspacePickerDialog {...props} />), props };
}

const row = (id: string) => screen.getByTestId(`workspace-picker-row-${id}`);
const choices = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-workspace-choice]'));
const choiceIds = () => choices().map((item) => item.dataset.workspaceId);
const cell = (id: string, name: string) =>
  row(id).querySelector<HTMLElement>(`:scope > [data-picker-cell="${name}"]`);

describe('WorkspacePickerDialog row layout', () => {
  it('offers only the actions each row supports', () => {
    renderPicker();
    fireEvent.click(screen.getByTestId('workspace-picker-hidden-toggle'));
    const actionNames = (id: string) =>
      within(cell(id, 'actions')!)
        .queryAllByRole('button')
        .map((button) => button.getAttribute('aria-label'));
    expect(actionNames('own')).toEqual([
      'picker_set_default: Personal',
      'hide_workspace: Personal',
    ]);
    expect(actionNames(ROOT_WORKSPACE_ID)).toEqual([
      'picker_set_default: Platform',
      'hide_workspace: Platform',
    ]);
    expect(actionNames('guest')).toEqual([
      'picker_pin: Guest board',
      'hide_workspace: Guest board',
    ]);
    expect(actionNames('hidden')).toEqual(['restore_workspace: Hidden loft']);
  });
});

describe('WorkspacePickerDialog row actions', () => {
  it('hides and restores without selecting, and waits while pending', () => {
    const vis = visibility({ pending: new Set(['other']) });
    const { props } = renderPicker({ visibility: vis });
    fireEvent.click(
      screen.getByRole('button', { name: 'hide_workspace: Recent lab' })
    );
    expect(vis.setHidden).toHaveBeenCalledWith('recent', true);
    expect(
      screen.getByRole('button', { name: 'hide_workspace: All hands' })
    ).toBeDisabled();
    fireEvent.click(screen.getByTestId('workspace-picker-hidden-toggle'));
    fireEvent.click(
      screen.getByRole('button', { name: 'restore_workspace: Hidden loft' })
    );
    expect(vis.setHidden).toHaveBeenCalledWith('hidden', false);
    expect(props.onSelect).not.toHaveBeenCalled();
  });
});

describe('WorkspacePickerDialog keyboard', () => {
  it('moves through rows, into row actions and selects from search', () => {
    const { props } = renderPicker();
    const search = screen.getByTestId('workspace-picker-search');
    search.focus();
    fireEvent.keyDown(search, { key: 'Home' });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell('own', 'main'));
    expect(cell('own', 'main')).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell(ROOT_WORKSPACE_ID, 'main'));
    expect(cell('own', 'main')).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAccessibleName(
      'picker_set_default: Platform'
    );
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(cell(ROOT_WORKSPACE_ID, 'main'));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(cell('long', 'main'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell('own', 'main'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(cell('long', 'main'));
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(props.onSelect).toHaveBeenCalledWith(longName);
    expect(props.preferences.record).toHaveBeenCalledWith('long');
  });

  it('selects the first match when Enter is pressed after searching', () => {
    const { props } = renderPicker();
    const search = screen.getByTestId('workspace-picker-search');
    fireEvent.change(search, { target: { value: 'lab' } });
    expect(choiceIds()).toEqual(['recent']);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(props.onSelect).toHaveBeenCalledWith(recent);
  });
});

function ShortcutHarness() {
  const [opened, setOpened] = useState(0);
  useWorkspacePickerShortcut(() => setOpened((count) => count + 1));
  return <output data-testid="opens">{opened}</output>;
}

describe('useWorkspacePickerShortcut', () => {
  it('opens on Ctrl+Shift+K and ignores plain Ctrl+K', () => {
    render(<ShortcutHarness />);
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('opens')).toHaveTextContent('0');
    fireEvent.keyDown(document, { key: 'K', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('opens')).toHaveTextContent('1');
    fireEvent.keyDown(document, { key: 'k', metaKey: true, shiftKey: true });
    expect(screen.getByTestId('opens')).toHaveTextContent('2');
  });
});

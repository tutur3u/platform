// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MeetingDocumentTab } from '@tuturuuu/internal-api/meet-call';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { DocumentTabs } from './document-tabs';

afterEach(cleanup);
const copy = messages.meet.collaboration;
const tabs = [
  { id: 'primary', kind: 'doc', createdAt: 0, updatedAt: 0 },
  { id: 'notes', kind: 'notes', title: 'QA notes', createdAt: 1, updatedAt: 1 },
  { id: 'rubric', kind: 'rubric', createdAt: 2, updatedAt: 2 },
] as unknown as MeetingDocumentTab[];

function mount(activeTabId = 'primary', actions?: ReactNode) {
  const handlers = {
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onRename: vi.fn(),
    onClose: vi.fn(),
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <DocumentTabs
          tabs={tabs}
          activeTabId={activeTabId}
          canCreate
          canClose={() => true}
          pending={false}
          actions={actions}
          {...handlers}
        />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  return handlers;
}

it('moves between tabs with arrows, Home and End', () => {
  const { onSelect } = mount('notes');
  const active = screen.getByRole('tab', { name: 'QA notes' });
  fireEvent.keyDown(active, { key: 'End' });
  expect(onSelect).toHaveBeenLastCalledWith('rubric');
  fireEvent.keyDown(active, { key: 'Home' });
  expect(onSelect).toHaveBeenLastCalledWith('primary');
  fireEvent.keyDown(active, { key: 'ArrowRight' });
  expect(onSelect).toHaveBeenLastCalledWith('rubric');
  fireEvent.keyDown(active, { key: 'ArrowLeft' });
  expect(onSelect).toHaveBeenLastCalledWith('primary');
});

it('renames the focused tab with F2 and restores the default title when cleared', () => {
  const { onRename } = mount('notes');
  fireEvent.keyDown(screen.getByRole('tab', { name: 'QA notes' }), {
    key: 'F2',
  });
  const input = screen.getByRole('textbox', { name: copy.rename_document });
  fireEvent.change(input, { target: { value: '   ' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRename).toHaveBeenCalledWith('notes', null);
});

it('keeps header actions and New doc outside the scrolling tab list', () => {
  mount('primary', <button type="button">Manage permissions</button>);
  const tablist = screen.getByRole('tablist', { name: copy.documents });
  const action = screen.getByRole('button', { name: 'Manage permissions' });
  const create = screen.getByRole('button', { name: copy.new_document });
  expect(tablist.contains(action)).toBe(false);
  expect(tablist.contains(create)).toBe(false);
  expect(
    action.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});

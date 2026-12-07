// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { Dialog } from '@tuturuuu/ui/dialog';
import { Tabs } from '@tuturuuu/ui/tabs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventDialogContent, EventDialogHeader } from './event-dialog-frame';

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock('@tuturuuu/ui/hooks/use-mobile', () => ({
  useIsMobile: () => mobile.value,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function renderDialog(onSubmitShortcut = vi.fn(), showModeTabs = true) {
  render(
    <Dialog open>
      <EventDialogContent onSubmitShortcut={onSubmitShortcut}>
        <Tabs value="manual">
          <EventDialogHeader
            event={{}}
            isEditing={false}
            showModeTabs={showModeTabs}
          />
        </Tabs>
        <textarea aria-label="Description" />
      </EventDialogContent>
    </Dialog>
  );
  return onSubmitShortcut;
}

beforeEach(() => {
  mobile.value = false;
});

describe('EventDialogContent', () => {
  it('saves on Cmd or Ctrl+Enter from any field, not on a plain Enter', () => {
    const submit = renderDialog();
    const description = screen.getByRole('textbox', { name: 'Description' });

    fireEvent.keyDown(description, { key: 'Enter' });
    expect(submit).not.toHaveBeenCalled();

    fireEvent.keyDown(description, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(description, { key: 'Enter', ctrlKey: true });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('lets Escape cancel an input method candidate without closing', () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <EventDialogContent onSubmitShortcut={vi.fn()}>
          <textarea aria-label="Notes" />
        </EventDialogContent>
      </Dialog>
    );
    const notes = screen.getByRole('textbox', { name: 'Notes' });
    fireEvent.keyDown(notes, { key: 'Escape', isComposing: true });
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(notes, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

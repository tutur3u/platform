import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { Toaster, toast } from './sonner';

function renderOpenDialog(children: ReactNode) {
  return render(<Dialog open>{children}</Dialog>);
}

describe('DialogContent presentation', () => {
  it('keeps the default centered dialog animation classes', () => {
    renderOpenDialog(
      <DialogContent>
        <DialogTitle>Default dialog</DialogTitle>
      </DialogContent>
    );

    const dialog = screen.getByRole('dialog', { name: 'Default dialog' });
    const className = dialog.getAttribute('class') ?? '';

    expect(className).toContain('top-[50%]');
    expect(className).toContain('left-[50%]');
    expect(className).toContain('data-[state=open]:animate-in');
    expect(className).toContain('data-[state=open]:fade-in-0');
    expect(className).toContain('data-[state=open]:zoom-in-95');
    expect(dialog).toHaveClass('rounded-[var(--dialog-radius,var(--radius))]');
    // Tall content scrolls inside a phone viewport instead of overflowing it.
    expect(dialog).toHaveClass('max-h-[calc(100dvh-2rem)]', 'overflow-y-auto');
  });

  it('names the close button with the supplied label', () => {
    renderOpenDialog(
      <DialogContent closeLabel="Đóng">
        <DialogTitle>Chi tiết</DialogTitle>
      </DialogContent>
    );
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeInTheDocument();
  });

  it('renders fullscreen content as an opaque non-animated viewport surface', () => {
    renderOpenDialog(
      <DialogContent presentation="fullscreen">
        <DialogTitle>Fullscreen dialog</DialogTitle>
      </DialogContent>
    );

    const dialog = screen.getByRole('dialog', { name: 'Fullscreen dialog' });
    const className = dialog.getAttribute('class') ?? '';

    expect(dialog).toHaveClass('fixed');
    expect(dialog).toHaveClass('inset-0');
    expect(dialog).toHaveClass('h-dvh');
    expect(dialog).toHaveClass('max-h-dvh');
    expect(dialog).toHaveClass('w-screen');
    expect(dialog).toHaveClass('max-w-none');
    expect(dialog).toHaveClass('bg-background');
    expect(dialog).toHaveClass('rounded-none');
    expect(dialog).toHaveClass('border-0');
    expect(dialog).toHaveClass('shadow-none');
    expect(className).not.toMatch(/animate-in|fade-in|zoom-in|slide-in/);
  });

  it('docks panel content to the right edge without an overlay when non-modal', () => {
    render(
      <Dialog open modal={false}>
        <DialogContent presentation="panel">
          <DialogTitle>Task panel</DialogTitle>
        </DialogContent>
      </Dialog>
    );

    const dialog = screen.getByRole('dialog', { name: 'Task panel' });

    expect(dialog).toHaveAttribute('data-presentation', 'panel');
    expect(dialog).toHaveClass('fixed', 'inset-y-0', 'right-0', 'h-dvh');
    expect(dialog).toHaveClass('border-l', 'sm:w-[28rem]');
    expect(dialog.getAttribute('class')).not.toContain('top-[50%]');
    expect(
      document.querySelector('[data-slot="dialog-overlay"]')
    ).not.toBeInTheDocument();
  });
});

describe('DialogContent safe areas', () => {
  it('pads a fullscreen dialog for the notch and home indicator', () => {
    renderOpenDialog(
      <DialogContent presentation="fullscreen">
        <DialogTitle>Fullscreen dialog</DialogTitle>
      </DialogContent>
    );

    const dialog = screen.getByRole('dialog', { name: 'Fullscreen dialog' });
    expect(dialog).toHaveClass(
      'pt-[env(safe-area-inset-top,0px)]',
      'pb-[env(safe-area-inset-bottom,0px)]'
    );
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass(
      'top-[calc(1rem+env(safe-area-inset-top,0px))]'
    );
  });
});

describe('a toast over an open dialog', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const open = async (onOpenChange: (open: boolean) => void) => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    Element.prototype.setPointerCapture = vi.fn();
    render(
      <>
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Settings</DialogTitle>
          </DialogContent>
        </Dialog>
        <Toaster />
      </>
    );
    // The dialog listens for outside presses from the next task on.
    await nextTask();
  };
  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  const press = async (element: Element) => {
    fireEvent.pointerDown(element);
    fireEvent.click(element);
    await nextTask();
  };

  it('runs its action and leaves the dialog open', async () => {
    const onOpenChange = vi.fn();
    const undo = vi.fn();
    await open(onOpenChange);
    toast.success('Saved', { action: { label: 'Undo', onClick: undo } });
    const action = await screen.findByText('Undo');

    await press(action);

    // Sonner removes the toast after its exit animation, while jsdom is still needed.
    await waitFor(() => expect(action).not.toBeInTheDocument());
    expect(undo).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('still closes on a press anywhere else outside', async () => {
    const onOpenChange = vi.fn();
    await open(onOpenChange);

    await press(document.body);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

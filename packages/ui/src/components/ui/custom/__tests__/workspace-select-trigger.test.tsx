import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../../dialog';
import {
  WorkspaceSelectTrigger,
  type WorkspaceSelectTriggerProps,
} from '../workspace-select-trigger';

const labels = {
  select: 'Select workspace',
  switch: 'Switch workspace',
  loading: 'Loading',
  invitations: 'invitations',
};

function renderTrigger(props: Partial<WorkspaceSelectTriggerProps> = {}) {
  return render(
    <Dialog>
      <DialogTrigger asChild>
        <WorkspaceSelectTrigger
          appearance="switch"
          labels={labels}
          workspace={{ name: 'Easy Center', tier: 'FREE' }}
          {...props}
        />
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Select workspace</DialogTitle>
        <DialogDescription>Choose a workspace</DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

describe('WorkspaceSelectTrigger', () => {
  it('opens the Select workspace dialog on click', () => {
    renderTrigger();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Switch workspace/ }));

    expect(
      screen.getByRole('dialog', { name: 'Select workspace' })
    ).toBeTruthy();
  });

  it('keeps a caller description alongside the invitation count', () => {
    renderTrigger({ invitationCount: 2, 'aria-describedby': 'caller-hint' });

    const ids = (
      screen
        .getByRole('button', { name: /^Switch workspace/ })
        .getAttribute('aria-describedby') ?? ''
    ).split(' ');
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe('caller-hint');
    expect(document.getElementById(ids[1] ?? '')?.textContent).toBe(
      '2 invitations'
    );
  });
});

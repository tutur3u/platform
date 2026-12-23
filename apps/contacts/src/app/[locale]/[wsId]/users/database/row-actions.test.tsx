import { fireEvent, render, screen } from '@testing-library/react';
import type { Row } from '@tuturuuu/ui/custom/tables/data-table';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRowActions } from './row-actions';

const state = vi.hoisted(() => ({
  preferences: vi.fn(),
}));

vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  }),
}));
vi.mock('../tutoring/use-tutoring-learner-preferences', () => ({
  tutoringLearnerPreferencesKey: () => ['key'],
  useTutoringLearnerPreferences: state.preferences,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/ws/users/database',
}));
vi.mock('./form', () => ({ default: () => <form aria-label="user-form" /> }));
vi.mock('./user-feedback-dialog', () => ({ UserFeedbackDialog: () => null }));
vi.mock('./components/request-profile-details-dialog', () => ({
  RequestProfileDetailsDialog: () => null,
}));

const openEditDialog = () => {
  render(
    <UserRowActions
      row={{ original: { id: 'learner', ws_id: 'ws' } } as Row<WorkspaceUser>}
      extraData={{ canUpdateUsers: true }}
    />
  );
  expect(state.preferences).not.toHaveBeenCalled();

  fireEvent.keyDown(screen.getByRole('button', { name: 'Open menu' }), {
    key: 'Enter',
  });
  fireEvent.click(screen.getByRole('menuitem', { name: 'common.edit' }));
};

describe('learner list edit dialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the tutoring settings under the learner form', () => {
    state.preferences.mockReturnValue({
      data: {
        available: true,
        canEdit: true,
        campusChoices: ['CS1'],
        preferences: {
          campusLabel: 'CS1',
          availableWeekdays: [3],
          skipAbsenceMakeUp: false,
          note: null,
        },
      },
      error: null,
      isPending: false,
    });

    openEditDialog();

    expect(state.preferences).toHaveBeenCalledWith('ws', 'learner');
    expect(
      screen
        .getByRole('form', { name: 'user-form' })
        .compareDocumentPosition(screen.getByText('learner_section_title'))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(
      screen.getByRole('switch', { name: 'learner_skip_absence' })
    ).toBeEnabled();
  });

  it('keeps only the learner form when tutoring is unavailable', () => {
    state.preferences.mockReturnValue({
      data: { available: false },
      error: null,
      isPending: false,
    });

    openEditDialog();

    expect(screen.getByRole('form', { name: 'user-form' })).toBeInTheDocument();
    expect(screen.queryByText('learner_section_title')).not.toBeInTheDocument();
  });
});

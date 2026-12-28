import { fireEvent, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import type { TutoringLearnerPreferencesResponse } from '@tuturuuu/internal-api/tutoring-learner-preferences';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveTutoringPreferencesView,
  TutoringPreferencesSection,
} from './tutoring-preferences-section';

const state = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  mutate: vi.fn(),
  forget: vi.fn(),
  cancelQueries: vi.fn(),
  success: vi.fn(),
}));

vi.mock('../../tutoring/tutoring-campus-cache', () => ({
  campusConfirmations: { forget: state.forget },
}));
vi.mock('@tanstack/react-query', () => ({
  useMutation: ({
    onSuccess,
  }: {
    onSuccess: (result: TutoringLearnerPreferencesResponse) => void;
  }) => {
    state.success.mockImplementation(onSuccess);
    return { mutate: state.mutate, isPending: false };
  },
  useQueryClient: () => ({
    cancelQueries: state.cancelQueries,

    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
  }),
}));
vi.mock('../../tutoring/use-tutoring-learner-preferences', () => ({
  tutoringLearnerPreferencesKey: () => ['key'],
  useTutoringLearnerPreferences: () => state.query,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const data = (
  overrides: Partial<TutoringLearnerPreferencesResponse> = {}
): TutoringLearnerPreferencesResponse => ({
  available: true,
  canEdit: true,
  campusChoices: ['CS1', 'CS2'],
  preferences: {
    campusLabel: 'CS2',
    availableWeekdays: [3],
    skipAbsenceMakeUp: false,
    note: null,
  },
  ...overrides,
});

describe('tutoring preferences view state', () => {
  it('maps each query outcome to one view', () => {
    expect(
      resolveTutoringPreferencesView({ error: null, isPending: true })
    ).toEqual({ kind: 'loading' });
    expect(
      resolveTutoringPreferencesView({
        error: new InternalApiError('Forbidden', 403),
        isPending: false,
      })
    ).toEqual({ kind: 'hidden' });
    expect(
      resolveTutoringPreferencesView({
        error: new InternalApiError('Not found', 404),
        isPending: false,
      })
    ).toEqual({ kind: 'hidden' });
    expect(
      resolveTutoringPreferencesView({
        error: new InternalApiError('Boom', 500),
        isPending: false,
      })
    ).toEqual({ kind: 'error' });
    expect(
      resolveTutoringPreferencesView({
        data: data({ available: false, canEdit: false }),
        error: null,
        isPending: false,
      })
    ).toEqual({ kind: 'hidden' });
    expect(
      resolveTutoringPreferencesView({
        data: data({ canEdit: false }),
        error: null,
        isPending: false,
      }).kind
    ).toBe('read_only');
    expect(
      resolveTutoringPreferencesView({
        data: data(),
        error: null,
        isPending: false,
      }).kind
    ).toBe('editable');
  });
});

describe('tutoring preferences section', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders nothing for a member without tutoring access', () => {
    state.query = {
      error: new InternalApiError('Forbidden', 403),
      isPending: false,
    };
    const { container } = render(
      <TutoringPreferencesSection userId="learner" wsId="ws" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('saves the edited weekdays, make-up opt-out and note', () => {
    state.query = { data: data(), error: null, isPending: false };
    render(<TutoringPreferencesSection userId="learner" wsId="ws" />);

    const save = screen.getByRole('button', { name: 'learner_save' });
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'policy_weekday_6' }));
    fireEvent.click(
      screen.getByRole('switch', { name: 'learner_skip_absence' })
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'learner_note' }), {
      target: { value: 'Weekends' },
    });
    fireEvent.click(save);

    expect(state.mutate).toHaveBeenCalledWith({
      campusLabel: 'CS2',
      availableWeekdays: [3, 6],
      skipAbsenceMakeUp: true,
      note: 'Weekends',
    });
  });

  it('drops saved campus confirmations before the next schedule read', () => {
    state.query = { data: data(), error: null, isPending: false };
    render(<TutoringPreferencesSection userId="learner" wsId="ws" />);
    state.success(
      data({ preferences: { ...data().preferences, campusLabel: 'CS1' } })
    );
    expect(state.cancelQueries).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['tutoring-sessions', 'ws'] })
    );
    expect(state.forget).toHaveBeenCalledWith('ws', 'learner');
  });

  it('shows a reader the values without editable controls', () => {
    state.query = {
      data: data({ canEdit: false }),
      error: null,
      isPending: false,
    };
    render(<TutoringPreferencesSection userId="learner" wsId="ws" />);

    expect(screen.getByText('learner_read_only')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'learner_save' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'learner_skip_absence' })
    ).toBeDisabled();
    expect(
      screen.getByRole('textbox', { name: 'learner_note' })
    ).toBeDisabled();
  });

  it('explains how to add campuses when the workspace has none', () => {
    state.query = {
      data: data({
        campusChoices: [],
        preferences: { ...data().preferences, campusLabel: null },
      }),
      error: null,
      isPending: false,
    };
    render(<TutoringPreferencesSection userId="learner" wsId="ws" />);
    expect(screen.getByText('learner_campus_no_options')).toBeInTheDocument();
  });
});

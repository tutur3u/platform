import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { TutoringSessionRecord } from '@tuturuuu/internal-api';
import { STANDARD_TUTORING_POLICY } from '@tuturuuu/internal-api/tutoring-policy';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../messages/en.json';
import { DEFAULT_SESSION_FILTERS } from './tutoring-filters';
import { DEFAULT_FORM } from './tutoring-types';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  updateTutoringSession: mocks.update,
}));
vi.mock('@tuturuuu/internal-api/tutoring', () => ({
  deleteTutoringSession: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock('./tutoring-export', () => ({ runTutoringExport: vi.fn() }));
vi.mock('./tutoring-session-filters', () => ({
  TutoringSessionFiltersBar: () => null,
}));
vi.mock('./tutoring-create-card', () => ({ TutoringCreateCard: () => null }));
vi.mock('./tutoring-parent-message-dialog', () => ({
  TutoringParentMessageDialog: () => null,
}));
// Renders only the real actions cell of each row.
vi.mock('@tuturuuu/ui/custom/tables/data-table', () => ({
  DataTable: ({ columnGenerator, data }: any) => {
    const column = columnGenerator({ t: (key: string) => key }).find(
      (item: any) => item.id === 'actions'
    );
    return data.map((original: any) => (
      <div key={original.id}>{column.cell({ row: { original } })}</div>
    ));
  },
}));
vi.mock('./tutoring-teacher-picker', () => ({
  TutoringTeacherPicker: ({ knownOptions, onChange, value }: any) => (
    <>
      <output>
        {knownOptions.find((option: any) => option.value === value)?.label ??
          value}
      </output>
      <button onClick={() => onChange('teacher-new')} type="button">
        Pick new
      </button>
      <button onClick={() => onChange('teacher-old')} type="button">
        Pick current
      </button>
      <button onClick={() => onChange('')} type="button">
        Clear
      </button>
    </>
  ),
}));

import { TutoringSessionsCard } from './tutoring-sessions-card';

const session = {
  id: 'session',
  teacher_user_id: 'teacher-old',
  session_date: '2030-01-03',
  start_time: '10:00:00',
  duration_minutes: 60,
  content: '',
  attendance_status: 'PENDING',
  student: { id: 'student', full_name: 'Synthetic learner' },
  teacher: { id: 'teacher-old', full_name: 'Old teacher' },
} as TutoringSessionRecord;

function mount({
  canManage = true,
  canReassignTeacher = true,
  status = 'PENDING',
}: {
  canManage?: boolean;
  canReassignTeacher?: boolean;
  status?: TutoringSessionRecord['attendance_status'];
} = {}) {
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: 0 } },
  });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <TutoringSessionsCard
          actions={{
            onCreate: vi.fn(),
            onCreateDialogOpenChange: vi.fn(),
            onCreateFormChange: vi.fn(),
            onFiltersChange: vi.fn(),
            onMark: vi.fn(),
            onParamsChange: vi.fn(),
            onResetFilters: vi.fn(),
          }}
          canManage={canManage}
          canReassignTeacher={canReassignTeacher}
          create={{ form: DEFAULT_FORM, isSubmitting: false, open: false }}
          error={null}
          exportQuery={{}}
          filters={DEFAULT_SESSION_FILTERS}
          groups={[]}
          isLoading={false}
          isMarking={false}
          isRefreshing={false}
          locale="en"
          onRetry={vi.fn()}
          pagination={{ count: 1, page: 1, pageSize: 20 }}
          policy={STANDARD_TUTORING_POLICY}
          sessions={[{ ...session, attendance_status: status }]}
          students={[]}
          wsId="center"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'Actions' }), {
    key: 'Enter',
  });
  return invalidate;
}

async function openDialog() {
  const invalidate = mount();
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'Change teacher' })
  );
  await screen.findByRole('dialog', { name: 'Change teacher' });
  return invalidate;
}
const save = () => screen.getByRole('button', { name: 'Change teacher' });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('change the teacher of a session', () => {
  it.each([
    ['a viewer', { canManage: false }],
    ['an editor limited to their own sessions', { canReassignTeacher: false }],
    ['a completed session', { status: 'DONE' as const }],
    ['a no-show session', { status: 'NO_SHOW' as const }],
    ['a cancelled session', { status: 'CANCELLED' as const }],
  ])('is not offered for %s', async (_label, props) => {
    mount(props);
    await screen.findByRole('menuitem', { name: 'Edit lesson content' });
    expect(
      screen.queryByRole('menuitem', { name: 'Change teacher' })
    ).not.toBeInTheDocument();
  });

  it('saves only the new teacher and refreshes the schedule', async () => {
    mocks.update.mockResolvedValue({ message: 'success' });
    const invalidate = await openDialog();
    expect(screen.getByText('Old teacher')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Pick new'));
    fireEvent.click(save());
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith('center', 'session', {
      teacherUserId: 'teacher-new',
    });
    expect(mocks.success).toHaveBeenCalledWith('Teacher changed');
    for (const key of ['tutoring-sessions', 'tutoring-payroll'])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key, 'center'] });
  });

  it('cannot save the current teacher or an empty choice', async () => {
    await openDialog();
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByText('Pick new'));
    expect(save()).toBeEnabled();
    fireEvent.click(screen.getByText('Pick current'));
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByText('Clear'));
    expect(save()).toBeDisabled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      Object.assign(new Error('conflict'), {
        code: 'SCHEDULING_CONFLICT',
        conflictSource: 'existing',
        conflicts: [
          {
            conflictType: 'teacher',
            sessionDate: '2030-01-03',
            startTime: '10:00:00',
            durationMinutes: 60,
          },
        ],
      }),
      'The session on 03/01/2030 at 10:00 (60 min): the selected tutor already has another session',
    ],
    [new Error('Forbidden'), 'Could not change the teacher. Try again.'],
  ])('keeps the dialog open when refused: %s', async (error, message) => {
    mocks.update.mockRejectedValue(error);
    const invalidate = await openDialog();
    fireEvent.click(screen.getByText('Pick new'));
    fireEvent.click(save());
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining(message))
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});

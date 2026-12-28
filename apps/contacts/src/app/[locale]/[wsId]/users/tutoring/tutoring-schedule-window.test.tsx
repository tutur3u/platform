// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { STANDARD_TUTORING_POLICY } from '@tuturuuu/internal-api/tutoring-policy';
import { useMemo, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  create: vi.fn(),
  queue: vi.fn(),
  policy: vi.fn(),
  sessions: vi.fn(),
  preferences: vi.fn(),
}));
// The address bar. nuqs leaves a parameter out when it has its default value.
const address = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let search = '';
  return {
    get: () => search,
    set: (next: string) => {
      if (next === search) return;
      search = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
});

vi.mock('@tuturuuu/internal-api', () => ({
  createTutoringSession: api.create,
  checkWorkspacePermission: async () => ({ hasPermission: true }),
  listWorkspaceUserGroupMembers: async () => ({
    data: [{ id: 'member', full_name: 'Support member' }],
  }),
  listWorkspaceUserGroups: async () => ({
    data: [{ id: 'support', name: 'Support group' }],
    count: 1,
  }),
  listAllWorkspaceUserGroups: async () => [],
  listTutoringQueue: api.queue,
  listTutoringSessions: api.sessions,
  listWorkspaceUserGroupSessions: async () => ({ data: [] }),
  markTutoringSession: vi.fn(),
  updateTutoringSession: vi.fn(),
}));
vi.mock(
  '@tuturuuu/internal-api/tutoring-learner-preferences',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@tuturuuu/internal-api/tutoring-learner-preferences')
    >()),
    getTutoringLearnerPreferences: api.preferences,
  })
);
vi.mock('@tuturuuu/internal-api/tutoring', () => ({
  deleteTutoringSession: vi.fn(),
  getTutoringPolicy: api.policy,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => {
  const actor = { actorId: 'synthetic-actor', assertActive: () => {} };
  return { useWorkspaceActor: () => actor };
});
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useFormatter: () => ({
    dateTime: (date: Date) => date.toISOString().slice(0, 10),
  }),
  useTranslations: () => (key: string) => key,
}));
vi.mock('nuqs', () => {
  const parser = {
    withDefault: (value: unknown) => ({ withOptions: () => ({ value }) }),
  };
  return {
    parseAsInteger: parser,
    parseAsString: parser,
    useQueryState: (name: string, { value }: { value: unknown }) => {
      const params = new URLSearchParams(
        useSyncExternalStore(address.subscribe, address.get, address.get)
      );
      const set = (next: unknown) => {
        const params = new URLSearchParams(address.get());
        if (next === value) params.delete(name);
        else params.set(name, String(next));
        address.set(params.toString());
      };
      return [params.get(name) ?? value, set];
    },
  };
});
vi.mock('@tuturuuu/ui/custom/feature-summary', () => ({ default: () => null }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock('@tuturuuu/ui/custom/combobox', () => ({ Combobox: () => null }));
// Renders the learner and the real actions cell of each row.
vi.mock('@tuturuuu/ui/custom/tables/data-table', () => ({
  DataTable: ({ columnGenerator, data = [] }: any) => {
    const column = columnGenerator({ t: (key: string) => key }).find(
      (item: any) => item.id === 'actions'
    );
    return data.map((original: any) => (
      <div key={original.id ?? original.student_user_id}>
        <p>{original.student_name ?? original.student?.full_name}</p>
        {column.cell({ row: { original } })}
      </div>
    ));
  },
}));
vi.mock('./tutoring-people-picker', () => ({
  WorkspacePersonPicker: () => null,
}));
vi.mock('./tutoring-session-filters', () => ({
  TutoringSessionFiltersBar: ({
    filters,
    onChange,
    onReset,
  }: {
    filters: { campus?: string };
    onChange: (next: { campus: string }) => void;
    onReset: () => void;
  }) => (
    <>
      <button
        type="button"
        onClick={() => onChange({ campus: 'River & Hill' })}
      >
        choose campus
      </button>
      <button type="button" onClick={onReset}>
        reset campus {filters.campus}
      </button>
    </>
  ),
}));
vi.mock('./tutoring-export', () => ({ runTutoringExport: vi.fn() }));
vi.mock('./tutoring-overview', () => ({ TutoringOverview: () => null }));
vi.mock('./tutoring-payroll', () => ({ TutoringPayroll: () => null }));
vi.mock('./tutoring-policy-card', () => ({ TutoringPolicyCard: () => null }));
vi.mock('./tutoring-parent-message-dialog', () => ({
  TutoringParentMessageDialog: ({ session }: any) =>
    session ? <div role="dialog">parent message</div> : null,
}));
vi.mock('./tutoring-change-teacher-dialog', () => ({
  TutoringChangeTeacherDialog: () => <div role="dialog">new teacher</div>,
}));
vi.mock('./tutoring-create-card', () => ({
  TutoringCreateCard: ({ form, onChange, onSubmit }: any) => (
    <>
      <output aria-label="learner">{form.studentLabel}</output>
      <button
        onClick={() =>
          onChange({
            ...form,
            sessionSlots: [
              {
                durationMinutes: 45,
                sessionDate: '2030-01-04',
                startTime: '14:00',
                teacherUserId: 'synthetic-teacher',
              },
            ],
          })
        }
        type="button"
      >
        choose a time
      </button>
      <button onClick={onSubmit} type="button">
        save
      </button>
    </>
  ),
}));

import { TutoringClient } from './tutoring-client';

/** The live page loads again for a new address and keeps nothing it held. */
function Page() {
  const search = useSyncExternalStore(
    address.subscribe,
    address.get,
    address.get
  );
  return <LoadedPage key={search} />;
}
function LoadedPage() {
  const client = useMemo(
    () =>
      new QueryClient({
        defaultOptions: { queries: { gcTime: 0, retry: false } },
      }),
    []
  );
  return (
    <QueryClientProvider client={client}>
      <TutoringClient
        canConfigure={false}
        canManage
        canReassignTeacher
        wsId="center"
      />
    </QueryClientProvider>
  );
}

const learner = {
  absence_deficit: 1,
  feedback_content: '',
  group_id: 'class',
  group_name: 'Synthetic class',
  missed_class_dates: ['2030-01-01'],
  missed_lesson_content: '',
  missed_post_content: '',
  missing_lesson_dates: [],
  reason_type: 'ABSENT_RECOVERY',
  source_feedback_id: null,
  student_name: 'Synthetic learner',
  student_user_id: 'learner',
};
const booked = {
  attendance_status: 'PENDING',
  content: '',
  duration_minutes: 60,
  id: 'session',
  session_date: '2030-01-03',
  start_time: '10:00:00',
  student: { full_name: 'Booked learner', id: 'booked' },
  teacher: { full_name: 'Synthetic teacher', id: 'teacher' },
  teacher_user_id: 'teacher',
};
const queueOf = (...data: unknown[]) => ({
  count: data.length,
  data,
  page: 1,
  pageSize: 20,
});
const settle = () => act(async () => {});

async function open(search: string) {
  address.set(search);
  render(<Page />);
  await screen.findByText(search ? 'Synthetic learner' : 'Booked learner');
}

beforeEach(() => {
  api.policy.mockResolvedValue({ policy: STANDARD_TUTORING_POLICY });
  api.queue.mockResolvedValue(queueOf(learner));
  api.sessions.mockResolvedValue(queueOf(booked));
  api.create.mockResolvedValue({
    createdCount: 1,
    id: 'created',
    ids: ['created'],
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the window for a new tutoring session', () => {
  it('stays open with its draft when opened from Needs support', async () => {
    await open('tab=queue');
    fireEvent.click(screen.getByRole('button', { name: 'schedule_support' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).toBeInTheDocument()
    );
    await settle();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('learner')).toHaveTextContent(
      'Synthetic learner'
    );
    expect(address.get()).toBe('tab=queue');
  });

  it('closes after saving and reloads the list without the learner', async () => {
    await open('tab=queue');
    fireEvent.click(screen.getByRole('button', { name: 'schedule_support' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('choose a time'));
    api.queue.mockResolvedValue(queueOf());
    fireEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    await waitFor(() =>
      expect(screen.queryByText('Synthetic learner')).not.toBeInTheDocument()
    );
    expect(api.create).toHaveBeenCalledExactlyOnceWith(
      'center',
      expect.objectContaining({ groupId: 'class', studentUserId: 'learner' })
    );
    expect(api.queue).toHaveBeenCalledTimes(2);
    expect(address.get()).toBe('tab=queue');
  });

  it('books from the continuous list and reloads its history even without a queue suggestion for the learner', async () => {
    api.policy.mockResolvedValue({
      policy: { ...STANDARD_TUTORING_POLICY, supportGroupIds: ['support'] },
    });
    const history = vi.fn().mockReturnValue(queueOf());
    api.sessions.mockImplementation((_ws, params) =>
      params?.studentUserId === 'member' ? history() : queueOf(booked)
    );
    await open('tab=queue');
    const panel = await screen.findByRole('table', { name: 'support_tab' });
    expect(within(panel).getByText('support_no_sessions')).toBeVisible();
    fireEvent.click(
      within(panel).getByRole('button', { name: 'schedule_support' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('learner')).toHaveTextContent(
      'Support member'
    );
    fireEvent.click(within(dialog).getByText('choose a time'));
    history.mockReturnValue(
      queueOf({
        ...booked,
        group_id: 'support',
        student_user_id: 'member',
        session_date: '2030-01-04',
        reason_type: 'WEAK_SUPPORT',
      })
    );
    fireEvent.click(within(dialog).getByText('save'));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    expect(api.create).toHaveBeenCalledExactlyOnceWith(
      'center',
      expect.objectContaining({
        groupId: 'support',
        studentUserId: 'member',
        reasonType: 'WEAK_SUPPORT',
        sourceFeedbackId: null,
      })
    );
    expect(await screen.findByText('support_waiting')).toBeVisible();
    expect(history).toHaveBeenCalledTimes(2);
    expect(address.get()).toBe('tab=queue');
  });

  it('opens from Schedule without changing the address', async () => {
    await open('');
    fireEvent.click(screen.getByRole('button', { name: 'create' }));
    await settle();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(address.get()).toBe('');
  });
});

describe('the windows of a scheduled session', () => {
  it.each([
    'edit_content',
    'parent_message',
    'change_teacher',
    'delete_session',
  ])('opens %s without changing the address', async (name) => {
    await open('');
    fireEvent.keyDown(screen.getByRole('button', { name: 'actions' }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(address.get()).toBe('');
  });
});

describe('schedule campus address and recovery', () => {
  const complete = {
    ...queueOf({ ...booked, learner_campus: 'River & Hill' }),
    pageSize: 100,
    totalPages: 1,
  };

  it.each([0, -5])('recovers from invalid page size %i', async (size) => {
    api.sessions.mockResolvedValue(complete);
    address.set('sessionCampus=River+%26+Hill&sessionPageSize=' + size);
    render(<Page />);
    expect(await screen.findByText('Booked learner')).toBeInTheDocument();
  });

  it('restores a campus, resets the page and clears the URL on reset', async () => {
    api.sessions.mockResolvedValue(complete);
    address.set('sessionPage=4');
    render(<Page />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'choose campus' })
    );
    expect(address.get()).toBe('sessionCampus=River+%26+Hill');
    expect(await screen.findByText('Booked learner')).toBeInTheDocument();
    expect(api.sessions).toHaveBeenCalledWith(
      'center',
      expect.objectContaining({ page: 1, pageSize: 100 }),
      expect.objectContaining({ signal: expect.anything() })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'reset campus River & Hill' })
    );
    expect(address.get()).toBe('');
    await waitFor(() =>
      expect(api.sessions).toHaveBeenCalledWith(
        'center',
        expect.objectContaining({ page: 1, pageSize: 20 })
      )
    );
  });

  it('shows the campus check only while a filtered schedule loads', async () => {
    address.set('sessionCampus=River+%26+Hill');
    const pending = Promise.withResolvers<unknown>();
    api.sessions.mockReturnValueOnce(pending.promise);
    render(<Page />);
    expect(await screen.findByText('loading_campus')).toBeInTheDocument();
    const response = {
      ...complete,
      data: [{ ...booked, student_user_id: 'booked', learner_campus: null }],
    };
    api.preferences.mockResolvedValue({
      available: true,
      preferences: { campusLabel: 'River & Hill' },
    });
    pending.resolve(response);
    expect(await screen.findByText('Booked learner')).toBeInTheDocument();
    expect(screen.queryByText('loading_campus')).not.toBeInTheDocument();
    expect(api.preferences).toHaveBeenCalledOnce();
    api.sessions.mockResolvedValue({
      ...response,
      data: [
        {
          ...response.data[0],
          student: { id: 'booked', full_name: 'Same learner' },
        },
      ],
    });
    await act(async () => {
      address.set('sessionCampus=River+%26+Hill&sessionPageSize=10');
    });
    expect(await screen.findByText('Same learner')).toBeInTheDocument();
    expect(api.preferences).toHaveBeenCalledOnce();
  });

  it('shows Retry without partial rows after a later page fails', async () => {
    address.set('sessionCampus=River+%26+Hill');
    api.sessions
      .mockResolvedValueOnce({
        ...complete,
        count: 101,
        totalPages: 2,
        data: Array.from({ length: 100 }, (_, index) => ({
          ...booked,
          learner_campus: 'River & Hill',
          id: String(index),
        })),
      })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(complete);
    render(<Page />);
    expect(await screen.findByText('sessions_load_failed')).toBeInTheDocument();
    expect(screen.queryByText('Booked learner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    expect(await screen.findByText('Booked learner')).toBeInTheDocument();
  });
});

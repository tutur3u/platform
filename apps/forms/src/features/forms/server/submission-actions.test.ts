import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestFormDefinition } from '../test-support/form-fixtures';

const mocks = vi.hoisted(() => ({
  sendWorkspaceEmail: vi.fn(),
}));

vi.mock('@tuturuuu/email-service', () => ({
  sendWorkspaceEmail: mocks.sendWorkspaceEmail,
}));

import {
  assertWorkspaceTaskListOwned,
  buildSubmissionNotificationEmail,
  buildSubmissionTaskContent,
  runFormSubmissionActions,
  stripInternalFormSettings,
} from './submission-actions';

const WS_ID = '50000000-0000-0000-0000-000000000002';
const FORM_ID = '50000000-0000-0000-0000-000000000001';
const CREATOR_ID = '50000000-0000-0000-0000-000000000003';
const LIST_ID = '50000000-0000-0000-0000-000000000099';
const RESPONSE_ID = '50000000-0000-0000-0000-000000000111';

describe('form submission actions', () => {
  beforeEach(() => {
    mocks.sendWorkspaceEmail.mockReset();
  });

  it('strips team notification emails and task automation from public form snapshots', () => {
    const def = createTestFormDefinition({
      settings: {
        ...createTestFormDefinition().settings,
        notificationEmails: ['ops@tuturuuu.com'],
        autoCreateTask: {
          enabled: true,
          listId: LIST_ID,
          titlePrefix: '[Booking]',
        },
      },
    });

    const sanitized = stripInternalFormSettings(def);
    expect(sanitized.settings.notificationEmails).toEqual([]);
    expect(sanitized.settings.autoCreateTask).toEqual({
      enabled: false,
      listId: null,
      titlePrefix: '',
    });
  });

  it('formats notification email and task card with preferred slot and answers', () => {
    const answers = [
      {
        question_title: 'Full name',
        answer_text: 'Nguyen An',
        answer_json: null,
      },
      {
        question_title: 'Preferred time slot',
        answer_text: '2026-12-23 14:00 ICT',
        answer_json: null,
      },
    ];

    const email = buildSubmissionNotificationEmail({
      formTitle: '<p>Free consultation</p>',
      submittedAt: '2026-12-22T04:30:00.000Z',
      respondentEmail: 'an@example.com',
      answerRows: answers,
    });
    expect(email.subject).toBe(
      '[Tuturuuu Forms] New response: Free consultation'
    );
    expect(email.html).toContain('Nguyen An');
    expect(email.html).toContain('2026-12-23 14:00 ICT');
    expect(email.text).toContain('Respondent email: an@example.com');

    const task = buildSubmissionTaskContent({
      formTitle: '<p>Free consultation</p>',
      titlePrefix: '[Consultation]',
      submittedAt: '2026-12-22T04:30:00.000Z',
      respondentEmail: 'an@example.com',
      answerRows: answers,
    });
    expect(task.name).toBe('[Consultation] Free consultation: Nguyen An');
    expect(task.description).toContain(
      'Preferred time slot: 2026-12-23 14:00 ICT'
    );
  });

  it('sends team notification email and creates a workspace-owned task card on submission', async () => {
    mocks.sendWorkspaceEmail.mockResolvedValue({ success: true });
    const insertedTasks: Record<string, unknown>[] = [];
    const adminClient = {
      from(table: string) {
        if (table === 'email_audit') {
          const q = {
            select: () => q,
            eq: () => q,
            in: () => q,
            limit: () => q,
            maybeSingle: async () => ({ data: null, error: null }),
          };
          return q;
        }
        if (table === 'task_lists') {
          const q = {
            select: () => q,
            eq: () => q,
            is: () => q,
            maybeSingle: async () => ({ data: { id: LIST_ID }, error: null }),
          };
          return q;
        }
        if (table === 'tasks') {
          return {
            insert(payload: Record<string, unknown>) {
              insertedTasks.push(payload);
              return {
                select: () => ({
                  single: async () => ({
                    data: { id: 'task-created-1' },
                    error: null,
                  }),
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    const def = createTestFormDefinition({
      title: 'Consultation booking',
      settings: {
        ...createTestFormDefinition().settings,
        notificationEmails: ['COO@tuturuuu.com', 'coo@tuturuuu.com'],
        autoCreateTask: {
          enabled: true,
          listId: LIST_ID,
          titlePrefix: '[Lead]',
        },
      },
    });

    const result = await runFormSubmissionActions({
      adminClient: adminClient as never,
      request: new NextRequest(
        'https://forms.tuturuuu.com/api/v1/shared/forms/abc',
        {
          method: 'POST',
        }
      ),
      form: {
        id: FORM_ID,
        ws_id: WS_ID,
        creator_id: CREATOR_ID,
        title: 'Consultation booking',
      },
      definition: def,
      responseId: RESPONSE_ID,
      answerRows: [
        { question_title: 'Name', answer_text: 'Minh', answer_json: null },
        {
          question_title: 'Preferred slot',
          answer_text: 'Tomorrow 10:00',
          answer_json: null,
        },
      ],
      submittedAt: '2026-12-22T04:30:00.000Z',
      respondentEmail: 'minh@company.vn',
    });

    expect(result).toEqual({
      notifiedRecipients: ['coo@tuturuuu.com'],
      createdTaskId: 'task-created-1',
    });
    expect(mocks.sendWorkspaceEmail).toHaveBeenCalledTimes(1);
    expect(insertedTasks).toHaveLength(1);
    expect(insertedTasks[0]).toMatchObject({
      name: '[Lead] Consultation booking: Minh',
      list_id: LIST_ID,
      creator_id: CREATOR_ID,
    });
  });

  it('refuses to create a task when the list does not belong to the form workspace', async () => {
    const adminClient = {
      from(table: string) {
        if (table === 'task_lists') {
          const q = {
            select: () => q,
            eq: () => q,
            is: () => q,
            maybeSingle: async () => ({ data: null, error: null }),
          };
          return q;
        }
        throw new Error(`Should not touch table ${table}`);
      },
    };

    const owned = await assertWorkspaceTaskListOwned(
      adminClient as never,
      WS_ID,
      LIST_ID
    );
    expect(owned).toBe(false);

    const def = createTestFormDefinition({
      settings: {
        ...createTestFormDefinition().settings,
        notificationEmails: [],
        autoCreateTask: {
          enabled: true,
          listId: LIST_ID,
          titlePrefix: '',
        },
      },
    });
    const result = await runFormSubmissionActions({
      adminClient: adminClient as never,
      request: new NextRequest(
        'https://forms.tuturuuu.com/api/v1/shared/forms/abc',
        {
          method: 'POST',
        }
      ),
      form: {
        id: FORM_ID,
        ws_id: WS_ID,
        creator_id: CREATOR_ID,
        title: 'Consultation booking',
      },
      definition: def,
      responseId: RESPONSE_ID,
      answerRows: [],
      submittedAt: '2026-12-22T04:30:00.000Z',
      respondentEmail: null,
    });
    expect(result).toEqual({ notifiedRecipients: [], createdTaskId: null });
  });
});

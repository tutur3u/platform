// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as generateCourse } from '@/app/api/ai/course/route';
import { POST as generateQuiz } from '@/app/api/ai/quiz/route';
import {
  DELETE as deleteFlashcard,
  PUT as updateFlashcard,
} from '@/app/api/v1/workspaces/[wsId]/flashcards/[flashcardId]/route';
import { POST as createFlashcard } from '@/app/api/v1/workspaces/[wsId]/flashcards/route';
import { DELETE as unlinkSet } from '@/app/api/v1/workspaces/[wsId]/quiz-sets/[setId]/modules/[moduleId]/route';
import { POST as linkSet } from '@/app/api/v1/workspaces/[wsId]/quiz-sets/[setId]/modules/route';
import { DELETE as deleteSet } from '@/app/api/v1/workspaces/[wsId]/quiz-sets/[setId]/route';
import { POST as createSet } from '@/app/api/v1/workspaces/[wsId]/quiz-sets/route';
import {
  DELETE as deleteQuiz,
  PUT as updateQuiz,
} from '@/app/api/v1/workspaces/[wsId]/quizzes/[quizId]/route';
import { POST as saveQuizzes } from '@/app/api/v1/workspaces/[wsId]/quizzes/route';
import { POST as saveQuestions } from '@/app/api/v1/workspaces/[wsId]/teach/courses/[courseId]/tests/[testId]/questions/route';
import {
  POST as createTest,
  PATCH as updateTest,
} from '@/app/api/v1/workspaces/[wsId]/teach/courses/[courseId]/tests/route';
import {
  createFakeSupabase,
  type FakeQueryCall,
} from '@/lib/testing/fake-supabase';
import { routeRequest } from '@/lib/testing/route-mocks';

const id = (n: number) => `00000000-0000-4000-8000-${`${n}`.padStart(12, '0')}`;
const WS = id(1);
const MINE = id(11);
const OTHER = id(12);
const CONTACT = id(21);
// Each item is used by my class, the other class, both, or no class.
const lesson = { mine: id(31), other: id(32) };
const test = { mine: id(41), other: id(42) };
const quiz = {
  mine: id(51),
  other: id(52),
  both: id(53),
  inOtherTest: id(54),
  inOtherSet: id(55),
  unused: id(56),
};
const set = { mine: id(61), other: id(62), both: id(63), unused: id(64) };
const card = { mine: id(71), other: id(72), both: id(73), unused: id(74) };
// In another workspace, but linked to a lesson.
const foreign = id(81);

type Row = Record<string, unknown>;
const links = (column: string, items: Record<string, string>): Row[] => [
  { [column]: items.mine, module_id: lesson.mine },
  { [column]: items.other, module_id: lesson.other },
  { [column]: items.both, module_id: lesson.mine },
  { [column]: items.both, module_id: lesson.other },
  { [column]: foreign, module_id: lesson.other },
];
const rowsFor = (items: Record<string, string>): Row[] =>
  [...Object.values(items), foreign].map((value) => ({
    id: value,
    ws_id: value === foreign ? id(2) : WS,
  }));
const TABLES: Record<string, Row[]> = {
  course_module_flashcards: links('flashcard_id', card),
  course_module_quiz_sets: links('set_id', set),
  course_module_quizzes: links('quiz_id', quiz),
  course_test_modules: [
    { module_id: lesson.mine, test_id: test.mine },
    { module_id: lesson.other, test_id: test.other },
  ],
  course_test_quizzes: [{ module_id: lesson.other, quiz_id: quiz.inOtherTest }],
  course_tests: [
    { course_id: MINE, id: test.mine },
    { course_id: OTHER, id: test.other },
  ],
  quiz_set_quizzes: [{ quiz_id: quiz.inOtherSet, set_id: set.other }],
  workspace_course_modules: [
    { group_id: MINE, id: lesson.mine, name: 'Mine' },
    { group_id: OTHER, id: lesson.other, name: 'Other' },
  ],
  workspace_flashcards: rowsFor(card),
  workspace_quiz_sets: rowsFor(set),
  workspace_quizzes: rowsFor(quiz),
  workspace_user_groups: [
    { id: MINE, ws_id: WS },
    { id: OTHER, ws_id: WS },
  ],
};
const WRITES = ['insert', 'upsert', 'update', 'delete'];

const mocks = vi.hoisted(() => ({
  checkAiCredits: vi.fn(),
  convertFile: vi.fn(),
  db: null as any,
  memberships: [] as { group_id: string; role: string; user_id: string }[],
  linkWorkspace: '',
  permissions: [] as string[],
  rpc: vi.fn(),
}));

vi.mock('@/lib/api-auth', async () =>
  (await import('@/lib/testing/route-mocks')).sessionAuthMock(
    () => mocks.db.client
  )
);
async function access(permission: string | string[] = 'ai_lab') {
  const { NextResponse } = await import('next/server');
  return [permission].flat().every((item) => mocks.permissions.includes(item))
    ? {
        normalizedWsId: '00000000-0000-4000-8000-000000000001',
        sbAdmin: { ...mocks.db.client, rpc: mocks.rpc },
      }
    : NextResponse.json({ message: 'No permission' }, { status: 403 });
}
vi.mock('@tuturuuu/education-core/education/access', () => ({
  requireEducationWorkspaceAccess: (options: { permission?: string }) =>
    access(options.permission),
}));
vi.mock('@tuturuuu/education-core/teach/api', () => ({
  requireTeachWorkspaceAccess: (options: { permission: string | string[] }) =>
    access(options.permission),
  validateTeachCourse: async ({ courseId }: { courseId: string }) => ({
    id: courseId,
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (item: string) => mocks.permissions.includes(item),
  }),
}));
vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getWorkspaceUserLinkForUser: async () =>
    mocks.linkWorkspace
      ? {
          virtual_user_id: '00000000-0000-4000-8000-000000000021',
          workspace_users: { ws_id: mocks.linkWorkspace },
        }
      : null,
}));
vi.mock('@tuturuuu/education-core/education/private-quiz-answers', () => ({
  attachPrivateWorkspaceQuizAnswers: vi.fn(),
  setPrivateWorkspaceQuizAnswer: vi.fn(),
}));
vi.mock('@tuturuuu/education-core/education/revalidate-quiz-paths', () => ({
  revalidateCourseModuleQuizPaths: vi.fn(),
  revalidateQuizLinkedModulePaths: vi.fn(),
}));
vi.mock('@ai-sdk/google', () => ({ google: vi.fn() }));
vi.mock('ai', () => ({ generateObject: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true, headers: {} }),
}));
vi.mock('@tuturuuu/ai/memory', () => ({ withAiMemory: vi.fn() }));
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));
vi.mock('@tuturuuu/ai/credits/cap-output-tokens', () => ({
  capMaxOutputTokensByCredits: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.checkAiCredits,
  deductAiCredits: vi.fn(),
}));
vi.mock('@tuturuuu/ai/tools/executors/markitdown', () => ({
  convertFileToMarkdownWithHeldCharge: mocks.convertFile,
}));

function answer(call: FakeQueryCall) {
  if (call.table === 'workspace_user_groups_users') {
    return { data: filter(call, mocks.memberships) };
  }
  const write = call.ops.find(({ method }) => WRITES.includes(method));
  if (write && write.method !== 'update' && write.method !== 'delete') {
    return { data: { id: id(99), ws_id: WS } };
  }
  const found = filter(call, TABLES[call.table] ?? []);
  const one = call.ops.some(({ method }) =>
    ['maybeSingle', 'single'].includes(method)
  );
  return { data: one ? (found[0] ?? null) : found };
}
function filter(call: FakeQueryCall, rows: Row[]) {
  return rows.filter((row) =>
    call.ops.every(({ args: [column, value], method }) => {
      const key = String(column);
      if (!(key in row)) return true;
      if (method === 'eq') return row[key] === value;
      if (method === 'in') return (value as unknown[]).includes(row[key]);
      return true;
    })
  );
}
const writes = () =>
  mocks.db.calls
    .filter((call: FakeQueryCall) =>
      call.ops.some(({ method }) => WRITES.includes(method))
    )
    .map((call: FakeQueryCall) => call.table);
const changed = () =>
  writes().length +
  mocks.rpc.mock.calls.length +
  mocks.checkAiCredits.mock.calls.length;

type Handler = (request: any, routeContext: any) => Promise<Response>;
function call(
  handler: unknown,
  method: string,
  { body, params }: { body?: unknown; params?: Record<string, string> }
) {
  return (handler as Handler)(
    routeRequest('/api', {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId: WS, ...params }) }
  );
}

type Side = 'mine' | 'other';
const classOf = { mine: MINE, other: OTHER };
const question = { question: 'Question?', type: 'paragraph' };
const flashcard = { back: 'Back', front: 'Front' };
const actions: Record<string, (side: Side) => Promise<Response>> = {
  'add a flashcard to a lesson': (side) =>
    call(createFlashcard, 'POST', {
      body: { ...flashcard, moduleId: lesson[side] },
    }),
  'change a flashcard of a lesson': (side) =>
    call(updateFlashcard, 'PUT', {
      body: flashcard,
      params: { flashcardId: card[side] },
    }),
  'delete a flashcard of a lesson': (side) =>
    call(deleteFlashcard, 'DELETE', { params: { flashcardId: card[side] } }),
  'add a quiz set to a lesson': (side) =>
    call(createSet, 'POST', { body: { moduleId: lesson[side], name: 'Set' } }),
  'link a quiz set': (side) =>
    call(linkSet, 'POST', {
      body: { moduleIds: [lesson[side]] },
      params: { setId: set.unused },
    }),
  'unlink a quiz set': (side) =>
    call(unlinkSet, 'DELETE', {
      params: { moduleId: lesson[side], setId: set[side] },
    }),
  'delete a quiz set of a lesson': (side) =>
    call(deleteSet, 'DELETE', { params: { setId: set[side] } }),
  'add quizzes to a lesson': (side) =>
    call(saveQuizzes, 'POST', {
      body: { moduleId: lesson[side], quizzes: [question] },
    }),
  'add quizzes to a linked quiz set': (side) =>
    call(saveQuizzes, 'POST', {
      body: { quizzes: [question], setId: set[side] },
    }),
  'change quizzes of a lesson in bulk': (side) =>
    call(saveQuizzes, 'POST', {
      body: { quizzes: [{ ...question, id: quiz[side] }] },
    }),
  'change a quiz of a lesson': (side) =>
    call(updateQuiz, 'PUT', {
      body: question,
      params: { quizId: quiz[side] },
    }),
  'delete a quiz of a lesson': (side) =>
    call(deleteQuiz, 'DELETE', { params: { quizId: quiz[side] } }),
  'create a test': (side) =>
    call(createTest, 'POST', {
      body: { moduleIds: [lesson[side]], name: 'Test' },
      params: { courseId: classOf[side] },
    }),
  'change a test': (side) =>
    call(updateTest, 'PATCH', {
      body: { id: test[side], name: 'Test' },
      params: { courseId: classOf[side] },
    }),
  'add test questions': (side) =>
    call(saveQuestions, 'POST', {
      body: { moduleId: lesson[side], quizzes: [question] },
      params: { courseId: classOf[side], testId: test[side] },
    }),
  'generate a quiz': (side) =>
    call(generateQuiz, 'POST', { body: { lessonId: lesson[side], wsId: WS } }),
};
const names = Object.keys(actions);
// These are refused because of the item, not because of a named class.
const itemActions = [
  'change a flashcard of a lesson',
  'delete a flashcard of a lesson',
  'delete a quiz set of a lesson',
  'add quizzes to a linked quiz set',
  'change quizzes of a lesson in bulk',
  'change a quiz of a lesson',
  'delete a quiz of a lesson',
];
const run = (name: string, side: Side) => actions[name]!(side);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.db = createFakeSupabase(answer);
  mocks.permissions = ['ai_lab', 'update_user_groups'];
  mocks.linkWorkspace = WS;
  mocks.memberships = [
    { group_id: MINE, role: 'TEACHER', user_id: CONTACT },
    { group_id: OTHER, role: 'STUDENT', user_id: CONTACT },
  ];
  mocks.rpc.mockResolvedValue({ data: id(99), error: null });
  mocks.checkAiCredits.mockResolvedValue({
    allowed: false,
    errorMessage: 'No credits',
  });
});

describe('class content with update_user_groups only', () => {
  it.each(names)('can %s of a class they manage', async (name) => {
    const response = await run(name, 'mine');
    // The generator stops at the credit check, after the class check.
    expect(response.status).toBe(name === 'generate a quiz' ? 403 : 200);
    expect(changed()).toBeGreaterThan(0);
  });

  it.each(names)('cannot %s of another class', async (name) => {
    const response = await run(name, 'other');
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: itemActions.includes(name)
        ? 'USED_IN_OTHER_CLASS'
        : 'CLASS_NOT_MANAGED',
    });
    expect(changed()).toBe(0);
  });

  it('cannot change items another class also uses', async () => {
    const remove = (handler: unknown, params: Record<string, string>) =>
      call(handler, 'DELETE', { params });
    const responses = [
      await remove(deleteFlashcard, { flashcardId: card.both }),
      await remove(deleteSet, { setId: set.both }),
      await remove(deleteQuiz, { quizId: quiz.both }),
      await remove(deleteQuiz, { quizId: quiz.inOtherTest }),
      await remove(deleteQuiz, { quizId: quiz.inOtherSet }),
      await call(saveQuestions, 'POST', {
        body: {
          moduleId: lesson.mine,
          quizzes: [{ ...question, id: quiz.inOtherTest }],
        },
        params: { courseId: MINE, testId: test.mine },
      }),
    ];
    for (const response of responses) {
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({
        code: 'USED_IN_OTHER_CLASS',
      });
    }
    expect(changed()).toBe(0);
  });

  it('gets "not found" for items of another workspace', async () => {
    const responses = [
      await call(updateFlashcard, 'PUT', {
        body: flashcard,
        params: { flashcardId: foreign },
      }),
      await call(deleteFlashcard, 'DELETE', {
        params: { flashcardId: foreign },
      }),
      await call(deleteSet, 'DELETE', { params: { setId: foreign } }),
      await call(updateQuiz, 'PUT', {
        body: question,
        params: { quizId: foreign },
      }),
      await call(deleteQuiz, 'DELETE', { params: { quizId: foreign } }),
      await call(saveQuizzes, 'POST', {
        body: { quizzes: [{ ...question, id: foreign }] },
      }),
    ];
    expect(responses.map(({ status }) => status)).toEqual(Array(6).fill(404));
  });

  it('cannot link a quiz set when one lesson is out of reach', async () => {
    const response = await call(linkSet, 'POST', {
      body: { moduleIds: [lesson.mine, lesson.other] },
      params: { setId: set.unused },
    });
    expect(response.status).toBe(403);
    expect(changed()).toBe(0);
  });

  it('can still use the shared library outside classes', async () => {
    const responses = [
      await call(createFlashcard, 'POST', { body: flashcard }),
      await call(updateFlashcard, 'PUT', {
        body: flashcard,
        params: { flashcardId: card.unused },
      }),
      await call(deleteFlashcard, 'DELETE', {
        params: { flashcardId: card.unused },
      }),
      await call(createSet, 'POST', { body: { name: 'Set' } }),
      await call(deleteSet, 'DELETE', { params: { setId: set.unused } }),
      await call(saveQuizzes, 'POST', { body: { quizzes: [question] } }),
      await call(updateQuiz, 'PUT', {
        body: question,
        params: { quizId: quiz.unused },
      }),
      await call(deleteQuiz, 'DELETE', { params: { quizId: quiz.unused } }),
    ];
    expect(responses.map(({ status }) => status)).toEqual(Array(8).fill(200));
  });

  it.each([
    ['is only a student of the class', 'STUDENT', WS],
    ['has no linked contact', 'TEACHER', ''],
    ['has a contact elsewhere', 'TEACHER', id(2)],
  ])('is refused when the member %s', async (_, role, linkWorkspace) => {
    mocks.memberships = [{ group_id: MINE, role, user_id: CONTACT }];
    mocks.linkWorkspace = linkWorkspace;
    for (const name of names) {
      expect((await run(name, 'mine')).status, name).toBe(403);
    }
    expect(changed()).toBe(0);
  });

  it('cannot add questions to a test of another class', async () => {
    const response = await call(generateQuiz, 'POST', {
      body: { lessonId: lesson.mine, testId: test.other, wsId: WS },
    });
    expect(response.status).toBe(404);
    expect(changed()).toBe(0);
  });

  it('writes nothing when the class check fails', async () => {
    mocks.db = createFakeSupabase((query) =>
      query.table === 'workspace_user_groups_users'
        ? { error: { message: 'boom' } }
        : answer(query)
    );
    for (const name of names) {
      expect((await run(name, 'mine')).status, name).toBe(500);
    }
    expect(changed()).toBe(0);
  });
});

describe('class content with a wider permission', () => {
  it.each(['view_user_groups', 'manage_users', 'manage_courses'])(
    '%s covers every class',
    async (permission) => {
      mocks.permissions.push(permission);
      for (const name of names) {
        const response = await run(name, 'other');
        expect(response.status, name).toBe(
          name === 'generate a quiz' ? 403 : 200
        );
      }
      expect(mocks.checkAiCredits).toHaveBeenCalled();
      expect(mocks.db.tables()).not.toContain('workspace_user_groups_users');
    }
  );
});

describe('linking a quiz set', () => {
  it.each([[['ai_lab']], [['ai_lab', 'view_user_groups']]])(
    'is refused with %j',
    async (permissions) => {
      mocks.permissions = permissions;
      expect((await run('link a quiz set', 'mine')).status).toBe(403);
      expect((await run('unlink a quiz set', 'mine')).status).toBe(403);
      expect(changed()).toBe(0);
    }
  );

  it.each(['manage_users', 'manage_courses'])(
    'stays open to %s',
    async (permission) => {
      mocks.permissions = ['ai_lab', permission];
      expect((await run('link a quiz set', 'other')).status).toBe(200);
      expect((await run('unlink a quiz set', 'other')).status).toBe(200);
    }
  );
});

describe('generating a course', () => {
  const generate = () =>
    call(generateCourse, 'POST', {
      body: {
        fileName: 'plan.pdf',
        groupId: OTHER,
        storagePath: `${WS}/user-groups/${OTHER}/plan.pdf`,
        wsId: WS,
      },
    });

  // view_user_groups is required here, and it covers every class.
  it('stays open to update_user_groups with view_user_groups', async () => {
    mocks.permissions = ['update_user_groups', 'view_user_groups'];
    mocks.convertFile.mockResolvedValue({ error: 'stop here', ok: false });
    await generate();
    expect(mocks.convertFile).toHaveBeenCalled();
  });

  it.each(['update_user_groups', 'view_user_groups'])(
    'is refused with only %s',
    async (permission) => {
      mocks.permissions = [permission];
      expect((await generate()).status).toBe(403);
      expect(mocks.convertFile).not.toHaveBeenCalled();
    }
  );
});

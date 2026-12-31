import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createBridgePageRoute } from '@tuturuuu/start-bridge/start/page-route';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { StudentTestDetailPage } from './student-test-detail-page';

const api = vi.hoisted(() => ({
  getTulearnCourse: vi.fn(),
  getTulearnTestAttempt: vi.fn(),
  saveTulearnTestAnswer: vi.fn(),
  startTulearnTest: vi.fn(),
  submitTulearnTest: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => api);
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: (href: string) =>
      router.navigate({ href, replace: true } as never),
  }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('gsap', () => ({ default: { registerPlugin: vi.fn() } }));
vi.mock('gsap/ScrollTrigger', () => ({ ScrollTrigger: {} }));
vi.mock('@gsap/react', () => ({ useGSAP: vi.fn() }));

const TEST_PATH = '/center/courses/course/tests/test';
// A page that keeps loading itself stops getting new texts here, so that a
// failing test ends.
const LOAD_LIMIT = 10;

const attempt = {
  id: 'attempt',
  test_id: 'test',
  user_id: 'learner',
  started_at: '2026-12-31T00:00:00.000Z',
  submitted_at: null as string | null,
  score: null,
  created_at: '2026-12-31T00:00:00.000Z',
};
const quizzes = [
  {
    id: 'q1',
    question: 'Water boils',
    type: 'true_false',
    content: null,
    score: 1,
  },
  {
    id: 'q2',
    question: 'Explain why',
    type: 'paragraph',
    content: null,
    score: 1,
  },
];

const confirm = vi.fn<(message?: string) => boolean>();
let testLoads = 0;
let refuseLoads = false;
let router: ReturnType<typeof makeRouter>;

function makeRouter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let messages = { ...en };
  const root = createRootRoute({ component: Outlet });
  const page = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...createBridgePageRoute({
      load: async (href) => {
        const isTest = href === TEST_PATH;
        if (isTest) {
          testLoads += 1;
          if (refuseLoads) throw new Error('refused');
          // Every page load brings its texts as a new object.
          if (testLoads <= LOAD_LIMIT) messages = { ...en };
        }
        return {
          pattern: '/$',
          head: { meta: [], links: [] },
          html: {},
          body: {},
          content: isTest ? (
            <QueryClientProvider client={queryClient}>
              <NextIntlClientProvider
                locale="en"
                messages={messages}
                timeZone="UTC"
              >
                <StudentTestDetailPage
                  courseId="course"
                  testId="test"
                  wsId="center"
                />
              </NextIntlClientProvider>
            </QueryClientProvider>
          ) : (
            <p>Page before the test</p>
          ),
        };
      },
    }),
  } as never);
  return createRouter({
    routeTree: root.addChildren([page]),
    history: createBrowserHistory(),
  });
}

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
const pressBack = async (steps = 1) => {
  window.history.go(-steps);
  await settle();
};
const question = () => screen.queryByRole('alertdialog');
/** Answers the open question, which must show its text. */
const answer = async (name: string) => {
  expect(question()?.textContent).toContain(en.courses.leaveTestConfirm);
  fireEvent.click(screen.getByRole('button', { name }));
  await settle();
  expect(question()).toBeNull();
};

/** Opens the page before the test, then the running test. */
async function openTest() {
  window.history.pushState(null, '', '/center/courses/course');
  router = makeRouter();
  render(<RouterProvider router={router} />);
  await screen.findByText('Page before the test');
  // Counted before the test opens, with one entry for its own page.
  const entries = window.history.length + 1;
  await act(() => router.navigate({ href: TEST_PATH } as never));
  await screen.findByText('Water boils');
  await settle();
  return entries;
}

beforeEach(() => {
  vi.resetAllMocks();
  testLoads = 0;
  refuseLoads = false;
  vi.stubGlobal('confirm', confirm);
  // jsdom has no scrolling.
  vi.stubGlobal('scrollTo', vi.fn());
  api.getTulearnCourse.mockResolvedValue({
    modules: [],
    tests: [
      {
        id: 'test',
        name: 'Science',
        start_at: null,
        duration_in_minutes: null,
        description: null,
        is_score_published: false,
        module_ids: [],
      },
    ],
  });
  api.getTulearnTestAttempt.mockResolvedValue({
    attempt,
    quizzes,
    answers: [],
  });
  api.saveTulearnTestAnswer.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  router.history.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('adds one history entry for a running test and loads the page once', async () => {
  const before = await openTest();
  expect({ loads: testLoads, entries: window.history.length - before }).toEqual(
    { loads: 1, entries: 1 }
  );
});

it('adds no entry when a page load brings new texts', async () => {
  const before = await openTest();
  await act(() => router.invalidate());
  await act(() => router.invalidate());
  await settle();
  expect({ loads: testLoads, entries: window.history.length - before }).toEqual(
    { loads: 3, entries: 1 }
  );
});

it('adds no second entry after a browser reload, and still asks', async () => {
  const before = await openTest();
  // A reload keeps the history, but starts the page and the router anew.
  cleanup();
  router.history.destroy();
  router = makeRouter();
  render(<RouterProvider router={router} />);
  await screen.findByText('Water boils');
  await settle();
  expect({ loads: testLoads, entries: window.history.length - before }).toEqual(
    { loads: 2, entries: 1 }
  );

  await pressBack();
  await answer(en.courses.leaveTestStay);

  expect(screen.getByText('Water boils')).toBeTruthy();
});

it('asks on every Back and keeps typed answers, even while loads are refused', async () => {
  const before = await openTest();
  refuseLoads = true;
  const text = screen.getByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(text, { target: { value: 'Not saved yet' } });

  await pressBack();
  await answer(en.courses.leaveTestStay);
  await pressBack();
  await answer(en.courses.leaveTestStay);

  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe(
    'Not saved yet'
  );
  expect(window.location.pathname).toBe(TEST_PATH);
  expect({ loads: testLoads, entries: window.history.length - before }).toEqual(
    { loads: 1, entries: 1 }
  );
});

it('asks once and goes to the page before when the learner leaves', async () => {
  await openTest();

  await pressBack();
  await answer(en.courses.leaveTestLeave);

  expect(await screen.findByText('Page before the test')).toBeTruthy();
  expect(window.location.pathname).toBe('/center/courses/course');
});

it('asks on the test when Back skips the extra entry, and then leaves', async () => {
  const before = await openTest();

  await pressBack(2);
  expect(window.location.pathname).toBe(TEST_PATH);
  await answer(en.courses.leaveTestStay);
  expect({ loads: testLoads, entries: window.history.length - before }).toEqual(
    { loads: 1, entries: 1 }
  );

  await pressBack();
  await answer(en.courses.leaveTestLeave);
  expect(await screen.findByText('Page before the test')).toBeTruthy();
  expect(window.location.pathname).toBe('/center/courses/course');
});

it('opens the course when the test has no page before it', async () => {
  await openTest();
  await pressBack();
  // The history of the test run is longer than that of a new tab.
  vi.spyOn(History.prototype, 'length', 'get').mockReturnValue(2);

  await answer(en.courses.leaveTestLeave);

  expect(await screen.findByText('Page before the test')).toBeTruthy();
  expect(window.location.pathname).toBe('/center/courses/course');
  // The course took the place of the extra entry: the test is one step back.
  await pressBack();
  expect(window.location.pathname).toBe(TEST_PATH);
});

it('still asks when a refresh of the course fails', async () => {
  await openTest();
  api.getTulearnCourse.mockRejectedValue(new Error('failed'));
  // Coming back to the tab reads the course again.
  window.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText(en.courses.testNotFound);

  await pressBack();
  await answer(en.courses.leaveTestLeave);

  expect(await screen.findByText('Page before the test')).toBeTruthy();
  expect(window.location.pathname).toBe('/center/courses/course');
});

it('does not ask when Back closes a window above the test', async () => {
  await openTest();
  History.prototype.pushState.call(
    window.history,
    { ...window.history.state, __testGuard: undefined },
    '',
    `${TEST_PATH}?settings=account`
  );

  await pressBack();
  expect(question()).toBeNull();
  expect(window.location.search).toBe('');
  expect(screen.getByText('Water boils')).toBeTruthy();

  await pressBack();
  await answer(en.courses.leaveTestStay);
  expect(screen.getByText('Water boils')).toBeTruthy();
});

it('warns before the browser closes a running test', async () => {
  await openTest();
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

it('leaves with one Back and no question after submitting', async () => {
  await openTest();
  confirm.mockReturnValue(true);
  api.submitTulearnTest.mockImplementation(async () => {
    api.getTulearnTestAttempt.mockResolvedValue({
      attempt: { ...attempt, submitted_at: '2026-12-31T01:00:00.000Z' },
      quizzes,
      answers: [],
    });
  });
  fireEvent.click(screen.getByRole('button', { name: en.courses.submitTest }));
  await screen.findByText(en.courses.testSubmitted);
  await settle();
  expect(window.location.pathname).toBe(TEST_PATH);
  expect(testLoads).toBe(1);

  await pressBack();

  await waitFor(() =>
    expect(window.location.pathname).toBe('/center/courses/course')
  );
  expect(await screen.findByText('Page before the test')).toBeTruthy();
  expect(question()).toBeNull();
});

// These suites exercise Ops Hub routes. Invalid board keys reject assertions,
// and the reserved tasks origin keeps the fixture separate from live services.
export const boardRuntimeFixtures = {
  BOARD_ASSERTION_AUDIENCE: 'runtime-fixture:https://board.invalid',
  BOARD_PUBLIC_KEY_A: 'runtime-fixture-invalid-key-a',
  BOARD_PUBLIC_KEY_B: 'runtime-fixture-invalid-key-b',
  BOARD_STATE_SECRET: 'runtime-fixture-only-board-state-secret',
  BOARD_TASKS_SCOPE: 'runtime-fixture-board',
  BOARD_TASKS_ORIGIN: 'https://tasks.invalid',
  BOARD_TASKS_TOKEN: 'runtime-fixture-only-tasks-token',
};

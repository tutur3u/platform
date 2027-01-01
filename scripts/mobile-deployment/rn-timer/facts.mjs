// Fixed values of the internal upload timer. Everything here is public.

export const REPOSITORY = 'tutur3u/platform';
export const APP = 'apps/mobile-react-native/';

/** The reviewed file on main that approves a commit for one platform. */
export const approvalFile = (platform) =>
  `.github/mobile-rn-internal-approval/${platform}`;

/** The repository variable, and the only value that lets the timer upload. */
export const HOLD_VARIABLE = 'MOBILE_RN_INTERNAL_TIMER';
export const HOLD_GO = 'upload-approved-app';

/** At most one upload per platform starts in each period. */
export const PERIOD_HOURS = 4;
/** A start needs this much of the Vietnam day, so no upload crosses midnight. */
export const HOURS_LEFT_FOR_START = 2.5;

export const TIMER_FILE = '.github/workflows/mobile-rn-internal-timer.yaml';
export const HOLD_FILE = '.github/workflows/mobile-rn-internal-hold.yaml';
/** The workflow that the timer starts. It builds, signs and uploads. */
export const DELIVERY_FILE =
  '.github/workflows/mobile-rn-internal-delivery.yaml';
/** Both workflows that can send this app to internal testers. */
export const HISTORY_FILES = Object.freeze([
  DELIVERY_FILE,
  '.github/workflows/mobile-deploy-stores.yaml',
]);

export const BOT = 'github-actions[bot]';
export const INTERNAL_GROUP = 'Internal';

/** Names in both workflows. The timer reads the history by them. */
export const TARGETS = Object.freeze({
  android: Object.freeze({
    mode: 'rn_internal_android',
    job: 'Sign React Native Android and deliver to Play internal',
    upload: 'Deliver to Google Play internal',
  }),
  ios: Object.freeze({
    mode: 'rn_internal_ios',
    job: 'Sign React Native iOS and deliver to TestFlight',
    upload: 'Deliver to the internal TestFlight group',
  }),
});
export const PLATFORMS = Object.freeze(Object.keys(TARGETS));
/** The job and the step of the timer that store a start. */
export const timerJob = (platform) => `Upload ${platform} when allowed`;
export const RECORD_STEP = 'Record the start';
export const WAIT_STEP = 'Wait for the fresh go of the timer';

/**
 * A run that GitHub never started and never ended. It counts as nothing only
 * while it has no job at all.
 */
export const STUCK_RUN = 52675373629;

/** Workflows that must pass on the exact commit, besides the rules of main. */
export const REQUIRED_WORKFLOWS = Object.freeze([
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
]);

export const SHA = /^[0-9a-f]{40}$/u;
export const RUN_ID = /^[1-9]\d{0,15}$/u;

/** A reason not to upload. `quiet` marks one that needs nobody's attention. */
export class Stop extends Error {
  constructor(message, { quiet = false } = {}) {
    super(message);
    this.name = 'Stop';
    this.quiet = quiet;
  }
}

export function stopUnless(condition, message) {
  if (!condition) throw new Stop(message);
}

const HOUR_MS = 60 * 60_000;
/** Vietnam is seven hours ahead of UTC all year. */
const vietnam = (time) => new Date(time + 7 * HOUR_MS);

export function vietnamDay(time) {
  return vietnam(time).toISOString().slice(0, 10);
}

/** The period of a moment: its Vietnam day and number, and its first moment. */
export function periodOf(time) {
  const index = Math.floor(vietnam(time).getUTCHours() / PERIOD_HOURS);
  const day = vietnamDay(time);
  const start =
    Date.parse(`${day}T00:00:00Z`) + (index * PERIOD_HOURS - 7) * HOUR_MS;
  return { name: `${day} ${index + 1}`, start };
}

export function hoursLeftInDay(time) {
  const midnight = Date.parse(`${vietnamDay(time)}T17:00:00Z`);
  return (midnight - time) / HOUR_MS;
}

/** Each start stores its record under this name. Its age gives the period. */
export const attemptName = (platform) => `rn-timer-attempt-${platform}`;

/** GitHub compares text without case, so the value is compared here. */
export function requireGo(value) {
  if (value === HOLD_GO) return;
  throw new Stop(
    value
      ? `${HOLD_VARIABLE} does not hold the exact go value.`
      : `${HOLD_VARIABLE} is missing or empty.`,
    { quiet: !value }
  );
}

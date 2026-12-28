/**
 * What an account can choose about its messages: a kind of message, and the way
 * it comes. Only choices that the website reads before it sends something. The
 * first one is about every email, the last one about every message on a phone.
 */
export const CHOICES = [
  'email_notifications/email',
  'workspace_activity/email',
  'security_alerts/email',
  'push_notifications/push',
] as const;
export type Choice = (typeof CHOICES)[number];
export type Choices = Record<Choice, boolean>;

export const isChoice = (value: unknown): value is Choice =>
  (CHOICES as readonly unknown[]).includes(value);

export type NoticesState = {
  signedIn: boolean;
  /** What the account said last. Null if it never said anything here. */
  known: Choices | null;
};

/** What the page about notifications may ask for. */
export type NoticesCalls = {
  /** At once and without the internet. */
  state: { given: Record<never, never>; answer: NoticesState };
  /**
   * Asks the account. `ahead`: nobody has opened the page yet, so the answer
   * stays in memory, and the sign-in is not renewed for it.
   */
  load: { given: { ahead?: true }; answer: Choices };
  set: { given: { choice: Choice; on: boolean }; answer: Choices };
};
export type NoticesCall = keyof NoticesCalls;

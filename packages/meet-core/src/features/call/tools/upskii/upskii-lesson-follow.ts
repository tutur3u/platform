/**
 * Where an attendee is in a presented lesson. They follow the presenter's
 * section until they page on their own, and stay there until they follow
 * again. The presenter always drives and is never browsing.
 */
export type UpskiiLessonFollow =
  | { kind: 'following' }
  | { kind: 'browsing'; section: number };

export const FOLLOWING: UpskiiLessonFollow = { kind: 'following' };

export type UpskiiLessonPosition = {
  /** The section this person sees. */
  index: number;
  /** The section the room is on. */
  presenter: number;
  following: boolean;
  total: number;
  canPrevious: boolean;
  canNext: boolean;
};

const clamp = (section: number, total: number) =>
  Math.max(0, Math.min(Number.isFinite(section) ? section : 0, total - 1));

export function upskiiLessonPosition({
  follow,
  presenterSection,
  total,
  drives,
}: {
  follow: UpskiiLessonFollow;
  presenterSection: number | undefined;
  total: number;
  /** This person moves the room. */
  drives: boolean;
}): UpskiiLessonPosition {
  const presenter = clamp(presenterSection ?? 0, total);
  const following = drives || follow.kind === 'following';
  const index =
    following || follow.kind !== 'browsing'
      ? presenter
      : clamp(follow.section, total);
  return {
    index,
    presenter,
    following,
    total,
    canPrevious: index > 0,
    canNext: index < total - 1,
  };
}

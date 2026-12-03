export type AttendanceSpan = {
  kind: 'member' | 'guest';
  person: string;
  joinedAt: string;
  leftAt: string | null;
};

export type ParticipantPoint = { at: string; members: number; guests: number };

export type ParticipantTimeline = {
  points: ParticipantPoint[];
  peak: number;
  people: number;
  bucketMinutes: number;
};

/** A chart stays readable at this many bars or fewer. */
const MAX_POINTS = 48;
const MINUTE = 60_000;

/**
 * Counts the distinct people present in each time bucket, from the first
 * join to the last leave (or `now` for people still in the room). A person
 * with several sessions in one bucket counts once.
 */
export function participantTimeline(
  spans: readonly AttendanceSpan[],
  now: Date
): ParticipantTimeline {
  const people = new Set(spans.map((span) => span.person)).size;
  if (!spans.length) return { points: [], peak: 0, people, bucketMinutes: 1 };
  const start = Math.min(...spans.map((span) => Date.parse(span.joinedAt)));
  const end = Math.max(
    ...spans.map((span) =>
      span.leftAt ? Date.parse(span.leftAt) : now.getTime()
    )
  );
  const bucketMinutes = Math.max(
    1,
    Math.ceil((end - start) / MINUTE / MAX_POINTS)
  );
  const width = bucketMinutes * MINUTE;
  const count = Math.max(1, Math.ceil((end - start) / width));
  const points: ParticipantPoint[] = [];
  let peak = 0;
  for (let index = 0; index < count; index += 1) {
    const from = start + index * width;
    const to = from + width;
    const present = { member: new Set<string>(), guest: new Set<string>() };
    for (const span of spans) {
      const joined = Date.parse(span.joinedAt);
      const left = span.leftAt ? Date.parse(span.leftAt) : now.getTime();
      if (joined < to && left >= from) present[span.kind].add(span.person);
    }
    const total = present.member.size + present.guest.size;
    peak = Math.max(peak, total);
    points.push({
      at: new Date(from).toISOString(),
      members: present.member.size,
      guests: present.guest.size,
    });
  }
  return { points, peak, people, bucketMinutes };
}

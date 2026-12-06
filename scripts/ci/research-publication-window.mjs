// The Research Worker's manual publication window. Until the end of
// RESEARCH_MANUAL_PUBLICATION_UNTIL (Asia/Ho_Chi_Minh), Research is admitted
// for a hand publication of its sealed artifact through a workflow_dispatch
// run at an exact main SHA, and the fleet lists it as manual. After that
// instant, or when the clock cannot be read, the fleet entry and the
// researchPublicationPolicy record in tuturuuu.ci.ts (same date, pinned by a
// test) both evaluate to held. Moving the date needs a Security Desk ACK in
// the same change.

export const RESEARCH_MANUAL_PUBLICATION_UNTIL = '2026-12-20';
export const RESEARCH_PUBLICATION_WORKFLOW = 'research-cloudflare.yaml';
export const RESEARCH_WINDOW_ENDED =
  'held: the Research manual publication window ended; renewal needs a Security Desk ACK';

const windowEnd = Date.parse(
  `${RESEARCH_MANUAL_PUBLICATION_UNTIL}T24:00:00+07:00`
);

/** True only while `now` is a readable instant before the window ends. */
export function researchPublicationOpen(now = new Date()) {
  const time = now instanceof Date ? now.getTime() : Number.NaN;
  return (
    Number.isFinite(time) && Number.isFinite(windowEnd) && time < windowEnd
  );
}

/** The production fleet entry for Research at `now`. */
export function researchFleetEntry(now = new Date()) {
  return researchPublicationOpen(now)
    ? {
        class: 'manual',
        slice: 'Research routing on (serving-worker republication)',
        until: RESEARCH_MANUAL_PUBLICATION_UNTIL,
        identity: null,
        workflow: RESEARCH_PUBLICATION_WORKFLOW,
      }
    : { class: 'held', reason: RESEARCH_WINDOW_ENDED, owner: 'Security Desk' };
}

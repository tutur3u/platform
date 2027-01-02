import assert from 'node:assert/strict';

export const LABELS = [
  'AI models and keys',
  'Not Now',
  'Start on this Mac',
  'Sign in to continue',
];
export const RULE =
  'Only before the first input proof in prepare(), allow up to 10 seconds for the question field to come to the front. Log every reading and elapsed time. After a complete reading, read again only with fieldHit false and no visible match. An uncertain match in such a reading is logged and decides nothing. A visible match stops immediately. An incomplete reading decides nothing and may be read again, also in arm() and during idle observation, for up to 5 seconds. It never extends the 10 seconds. If no complete reading comes in that time, the trial stops. Timeout means NOT TESTED. Apply the full rule as soon as the field is in front. Apart from an incomplete reading, never retry the visibility check in arm() or during idle observation. In the deciding reading a match that is proven hidden may continue. Everything else stops. Ask for the question field centre three times in one reading, waiting 0.3 seconds between calls. Discard the first answer. If the second or third answer is missing or they identify different elements, the reading is incomplete. Judge only the third answer. Accept only the field itself or a hit whose accessibility parents reach that same field. A broken chain or unknown role counts as covered. On a miss log only the hit and parent roles for that path. Each match must belong to a page other than Chat. Intersect its bounds with those of its window and the single screen. Require Chat in front at the centre and four corners of the intersection. Record an empty intersection separately with all three bounds. Require a real click, keyboard focus, typing and clearing in that field. After each click, typed character and deletion in the input proof, check focus and the exact expected value in the named question field every 0.2 seconds for up to 5 seconds per input. Apply the same check for an empty field after the final activity key in the clean and deleted cases. The app must be in front in the same reading. Never repeat the input. Lock a picture of each complete reading with a match during preparation. Record every match in the deciding reading as a finding.';
const FINDING = 'text of another page is still readable behind the chat';

const rectangle = (box) =>
  Array.isArray(box) &&
  box.length === 4 &&
  box.every(Number.isFinite) &&
  box[2] > 0 &&
  box[3] > 0 &&
  Number.isFinite(box[0] + box[2]) &&
  Number.isFinite(box[1] + box[3]);

// Reconstruct the entire area that must be sampled, including at receipt time.
function intersection(...boxes) {
  assert.ok(boxes.every(rectangle));
  const left = Math.max(...boxes.map(([x]) => x));
  const top = Math.max(...boxes.map(([, y]) => y));
  const right = Math.min(...boxes.map(([x, , width]) => x + width));
  const bottom = Math.min(...boxes.map(([, y, , height]) => y + height));
  if (right <= left || bottom <= top) return [];
  return [left, top, right - left, bottom - top];
}

function hidden(row) {
  const { label, role, position, window, screen, overlap } = row;
  assert.ok(LABELS.includes(label));
  assert.match(role, /^AX[A-Za-z]+$/u);
  assert.equal(typeof overlap, 'boolean');
  const sampled = intersection(position, window, screen);
  assert.deepEqual(row, {
    label,
    role,
    position,
    window,
    screen,
    sampled,
    chatHits: sampled.length ? 5 : 0,
    overlap,
    visible: false,
  });
}

const WAIT_MS = 10_000;
// An element can disappear while the tree is read. This is no evidence either way.
const INCOMPLETE_MS = 5000;

// Limit diagnostics to fixed labels, accessibility roles and geometry.
function diagnostic(row) {
  const { label, role, position, window, screen, sampled } = row ?? {};
  const { chatHits, overlap, visible } = row ?? {};
  return {
    label: LABELS.includes(label) ? label : 'unknown',
    role:
      typeof role === 'string' && /^AX[A-Za-z]+$/u.test(role)
        ? role
        : 'unknown',
    position: rectangle(position) ? position : 'unknown',
    window: rectangle(window) ? window : 'unknown',
    screen: rectangle(screen) ? screen : 'unknown',
    sampled:
      rectangle(sampled) || (Array.isArray(sampled) && !sampled.length)
        ? sampled
        : 'unknown',
    chatHits: [0, 1, 2, 3, 4, 5].includes(chatHits) ? chatHits : 'unknown',
    overlap: typeof overlap === 'boolean' ? overlap : 'unknown',
    visible: typeof visible === 'boolean' ? visible : 'unknown',
  };
}

const HIT_ROLES = new Set([
  'AXTextArea',
  'AXTextField',
  'AXStaticText',
  'AXGroup',
  'AXButton',
  'AXLink',
  'AXImage',
  'AXScrollArea',
  'AXWebArea',
  'AXWindow',
  'AXApplication',
  'AXMenu',
  'AXMenuItem',
  'AXSheet',
  'AXDialog',
  'AXPopover',
  'AXPopUpButton',
  'AXComboBox',
  'AXHeading',
  'AXList',
]);

// The helper compares each element to the unique field by identity. Only
// roles and that comparison cross the boundary, never names or field values.
export function fieldEvidence(path) {
  if (!Array.isArray(path) || !path.length) return {};
  const roles = path.slice(0, 64).map((node) => {
    const role = node?.role;
    return typeof role === 'string' && /^AX[A-Za-z]{1,48}$/u.test(role)
      ? role
      : 'unknown';
  });
  const fieldHit =
    path.length <= 64 &&
    ['AXTextArea', 'AXTextField'].includes(roles.at(-1)) &&
    roles.every(
      (role, index) =>
        HIT_ROLES.has(role) &&
        !['AXWebArea', 'AXWindow', 'AXApplication'].includes(role) &&
        path[index].field === (index === roles.length - 1)
    );
  return { fieldHit, roles };
}

// A failed read is incomplete. Never include the helper's raw output in the log.
function sample(read, timeout) {
  try {
    return read(timeout);
  } catch {
    return null;
  }
}

// Read again only when Chat is not in front yet during preparation, or when a
// reading is incomplete. Charge the helper itself against the same limits.
async function inFront({ read, now, sleep, log, capture }, first, previous) {
  const start = now();
  let broken = null;
  const left = () =>
    Math.min(
      first ? WAIT_MS - (now() - start) : Infinity,
      broken === null ? Infinity : INCOMPLETE_MS - (now() - broken)
    );
  for (;;) {
    const remaining = Math.floor(left());
    if (remaining <= 0) break;
    const reading = sample(
      read,
      remaining === Infinity ? undefined : remaining
    );
    const elapsed = now() - start;
    const { matches } = reading ?? {};
    const { fieldHit, roles } = fieldEvidence(reading?.hitPath);
    const complete =
      reading?.complete === true &&
      typeof fieldHit === 'boolean' &&
      Array.isArray(matches);
    const changed =
      complete &&
      matches.length > 0 &&
      JSON.stringify(previous) !== JSON.stringify(matches);
    if (first || !complete || !fieldHit || changed)
      log('Chat accessibility', {
        elapsed_ms: Math.ceil(elapsed),
        complete,
        fieldHit: typeof fieldHit === 'boolean' ? fieldHit : 'unknown',
        ...(fieldHit === false
          ? { hitRole: roles[0], parents: roles.slice(1) }
          : {}),
        matches: Array.isArray(matches) ? matches.map(diagnostic) : [],
      });
    capture(changed);
    if (Array.isArray(matches) && matches.some((row) => row?.visible === true))
      return { failure: 'match visible' };
    if (complete) {
      if (left() <= 0) break;
      broken = null;
      if (fieldHit) return { matches };
      if (!first) return { failure: 'field covered' };
    } else broken ??= now();
    if (left() <= 0) break;
    await sleep(Math.min(200, left()));
  }
  if (broken !== null) return { failure: 'incomplete reading' };
  log('Chat wait expired', { elapsed_ms: Math.ceil(now() - start) });
  return { failure: 'field covered' };
}

// Only preparation may wait or send input. During the quiet interval each
// match must already have passed the input check in exactly the same place.
export async function checkChat({
  preparing,
  previous,
  read,
  now,
  sleep,
  log,
  picture,
  probe,
}) {
  const first = preparing && previous === undefined;
  let captured = false;
  const capture = (changed) => {
    captured = false;
    if (!changed) return;
    picture();
    captured = true;
  };
  let reason = 'incomplete reading';
  try {
    const { matches, failure } = await inFront(
      { read, now, sleep, log, capture },
      first,
      previous
    );
    if (failure) reason = failure;
    else {
      reason = 'match uncertain';
      for (const row of matches) hidden(row);
      if (!first) {
        reason = 'new match';
        assert.ok(Array.isArray(previous));
        for (const row of matches)
          assert.ok(
            previous.some((one) => JSON.stringify(one) === JSON.stringify(row))
          );
        return previous;
      }
      reason = 'click';
      assert.ok(probe.click());
      reason = 'focus';
      assert.ok(probe.focus(''));
      reason = 'typing';
      probe.type();
      assert.ok(probe.focus('x'));
      reason = 'clearing';
      probe.clear();
      assert.ok(probe.focus(''));
      return matches;
    }
  } catch {
    // Only the fixed reason for this step is suitable for the public log.
  }
  log('Chat proof failed', reason);
  if (!captured) picture();
  throw new Error(reason);
}

export function findingsOf(matches) {
  assert.ok(Array.isArray(matches));
  return matches.map((row) => {
    hidden(row);
    return {
      finding: row.sampled.length
        ? FINDING
        : 'text of another page remains accessible outside the visible window',
      ...row,
      proof: row.sampled.length
        ? 'The system hit the field and Chat at all five points inside the window and screen. Click, focus, typing and clearing passed.'
        : 'No part of the match lies inside both the window and screen. The system hit the field. Click, focus, typing and clearing passed.',
    };
  });
}

export const ANSWER_FINDING = Object.freeze({
  finding:
    'The answer finished after the idle wait was checked in the stored data. That chat was not opened on screen. Opening a saved chat on screen was tested in the upgrade trials.',
});

export function verifyFindings(reports) {
  assert.deepEqual(Object.keys(reports).sort(), [
    'answer',
    'clean',
    'deleted',
    'draft',
  ]);
  assert.deepEqual(reports.answer.at(-1), ANSWER_FINDING);
  for (const report of [
    reports.draft,
    reports.clean,
    reports.deleted,
    reports.answer.slice(0, -1),
  ]) {
    const rows = report.map(({ finding, proof, ...row }) => row);
    assert.deepEqual(report, findingsOf(rows));
  }
  return reports;
}

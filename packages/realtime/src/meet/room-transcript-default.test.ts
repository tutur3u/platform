import { describe, expect, it } from 'vitest';
import { createMeetRoomSnapshot } from './index';
import { acceptMira } from './room-mira.fixtures';
import {
  admit,
  alice,
  bob,
  env,
  host,
  miraOn,
  ok,
  sessionId,
  svc,
  transcriptChoice,
} from './room-self-capture.fixtures';

describe('transcript mode default', () => {
  const read = { action: 'transcript.consent.read' };

  it('defaults to per-speaker only for an admitted workspace and preserves explicit room mode', () => {
    const state = admit(createMeetRoomSnapshot(), host);
    expect(svc(state, host, read).body).toMatchObject({ mode: 'self' });
    expect(svc(state, host, read, undefined, {}, {}).body).toMatchObject({
      mode: 'room',
    });
    const fallback = ok(
      svc(state, host, { action: 'transcript.mode.set', mode: 'room' })
    );
    expect(svc(fallback, host, read).body).toMatchObject({ mode: 'room' });
  });

  it('starts for consenting speakers while someone is pending and keeps mode locked', () => {
    let state = [host, alice, bob].reduce(admit, createMeetRoomSnapshot());
    state = ok(svc(state, host, read, undefined, {}, env));
    state = acceptMira(state, host, 1, 900_000);
    state = miraOn(state, alice, 900_001);
    state = ok(svc(state, alice, transcriptChoice('allow'), 900_002));
    const started = svc(state, host, {
      action: 'transcript.session',
      sessionId,
      active: true,
      protocol: 'self_v1',
      generation: 1,
    });
    state = ok(started);
    expect(svc(state, alice, read).body).toMatchObject({
      fence: { pending: 2 },
      session: { sessionId, protocol: 'self_v1' },
    });
    expect(
      svc(state, host, { action: 'transcript.mode.set', mode: 'room' }).status
    ).toBe(409);
  });
});
